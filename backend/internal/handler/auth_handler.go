package handler

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/dto"
	"ila/backend/internal/middleware"
	"ila/backend/internal/service"
	"ila/backend/internal/session"
	"ila/backend/internal/turnstile"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/httpx"
)

// sessionIDRevoker mencabut satu baris sesi saat user keluar.
type sessionIDRevoker interface {
	Revoke(ctx context.Context, id, userID string) error
}

// AuthHandler adalah pintu HTTP untuk pendaftaran, masuk, dan profil akun.
type AuthHandler struct {
	authService service.AuthService
	issuer      service.TokenIssuer
	revoker     sessionIDRevoker
	limiter     LoginLimiter
	// registerLimiter opsional; nil berarti hanya batas per IP middleware.
	registerLimiter RegisterLimiter
	// accessGate memutuskan apakah pendaftaran mandiri masih terbuka.
	// Nil berarti terbuka — hanya untuk pemanggil lama dan pengujian.
	accessGate AccessGate
	// invites dipakai saat pintu mandiri tertutup: satu-satunya jalan masuk
	// adalah tautan undangan. Nil berarti jalur undangan tidak tersedia.
	invites InviteRegistrar
	// inviteFailLimiter membatasi percobaan kode undangan yang gagal per IP
	// agar kode tidak bisa di-brute-force saat mode invite-only aktif.
	inviteFailLimiter LoginLimiter
	// turnstile memeriksa tantangan manusia pada pendaftaran.
	turnstile       turnstile.Verifier
	registrationOTP service.RegistrationOTPService
	logger          *slog.Logger
	cookies         session.Config
	jwtExpiry       time.Duration
}

// InviteRegistrar memakai satu undangan lalu membuat akun.
type InviteRegistrar interface {
	Klaim(ctx context.Context, code string, req dto.RegisterRequest) (*dto.UserResponse, error)
}

// AccessGate melaporkan apakah pendaftaran mandiri masih dibuka.
//
// Dipisahkan dari settings.Service agar handler tidak bergantung pada
// pembacaan basis data dan tetap mudah diuji.
type AccessGate interface {
	// InviteOnly bernilai true bila akun baru hanya boleh lahir dari undangan admin.
	InviteOnly(ctx context.Context) bool
}

// ErrPendaftaranTertutup adalah penolakan pendaftaran saat mode undangan.
var ErrPendaftaranTertutup = errors.Join(
	apperror.ErrForbidden,
	errors.New("Pendaftaran hanya lewat undangan. Hubungi admin untuk akun."),
)

// NewAuthHandler merangkai handler autentikasi.
func NewAuthHandler(
	authService service.AuthService,
	limiter LoginLimiter,
	registerLimiter RegisterLimiter,
	cookies session.Config,
	jwtExpiry time.Duration,
) *AuthHandler {
	return &AuthHandler{
		authService:     authService,
		limiter:         limiter,
		registerLimiter: registerLimiter,
		cookies:         cookies,
		jwtExpiry:       jwtExpiry,
	}
}

// SetAccessGate memasang penjaga pendaftaran. Dipanggil saat perakitan router
// agar konstruktor lama tetap sah.
func (h *AuthHandler) SetAccessGate(gate AccessGate) {
	h.accessGate = gate
}

// SetInviteRegistrar memasang jalur pendaftaran lewat undangan.
func (h *AuthHandler) SetInviteRegistrar(reg InviteRegistrar) {
	h.invites = reg
}

// SetInviteFailLimiter memasang pembatas kegagalan kode undangan per IP.
func (h *AuthHandler) SetInviteFailLimiter(limiter LoginLimiter, logger *slog.Logger) {
	h.inviteFailLimiter = limiter
	h.logger = logger
}

// SetTurnstile memasang verifikator Cloudflare Turnstile pada pendaftaran.
func (h *AuthHandler) SetTurnstile(verifier turnstile.Verifier) {
	h.turnstile = verifier
}

// SetRegistrationOTP memasang layanan verifikasi OTP email untuk pendaftaran 2 langkah.
func (h *AuthHandler) SetRegistrationOTP(otp service.RegistrationOTPService) {
	h.registrationOTP = otp
}

// WithSessionRevoker menyambungkan verifikasi token dan pencabutan sesi ke DB
// agar Logout langsung menandai sesi dicabut dan login ulang menimpa sesi lama.
func (h *AuthHandler) WithSessionRevoker(issuer service.TokenIssuer, revoker sessionIDRevoker) *AuthHandler {
	h.issuer = issuer
	h.revoker = revoker
	return h
}

func (h *AuthHandler) currentCookieSession(c *gin.Context) (sessionID, userID string) {
	if h.issuer == nil {
		return "", ""
	}
	raw := session.CookieValue(c, h.cookies.SessionName)
	if raw == "" {
		return "", ""
	}
	claims, err := h.issuer.Verify(raw)
	if err != nil {
		return "", ""
	}
	return claims.SessionID, claims.UserID
}

// gateTertutup melaporkan apakah pendaftaran mandiri sedang ditutup.
// Tanpa gerbang (pemanggil lama), pintu dianggap terbuka.
func (h *AuthHandler) gateTertutup(ctx context.Context) bool {
	if h.accessGate == nil {
		return false
	}
	return h.accessGate.InviteOnly(ctx)
}

// RequestRegisterOTP menangani POST /api/v1/auth/register/otp/request.
func (h *AuthHandler) RequestRegisterOTP(c *gin.Context) {
	if h.registrationOTP == nil {
		c.Error(apperror.ErrNotFound)
		return
	}
	var req dto.RegisterOTPRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	if h.turnstile != nil && h.turnstile.Enabled() {
		if err := h.turnstile.Verify(c.Request.Context(), req.TurnstileToken, c.ClientIP()); err != nil {
			c.Error(httpx.WrapValidation(err.Error()))
			return
		}
	}
	// Verifikasi kode undangan sebelum mengirim OTP bila mode invite_only aktif
	// atau bila pendaftar datang membawa tautan undangan di mode apa pun
	// (pre_register maupun open), agar kode tidak bisa di-brute-force.
	gateClosed := h.gateTertutup(c.Request.Context())
	otpInviteCode := strings.TrimSpace(req.InviteCode)
	if gateClosed || otpInviteCode != "" {
		inviteKey := "invite:" + c.ClientIP()
		if h.inviteFailLimiter != nil && h.inviteFailLimiter.Blocked(inviteKey) {
			retry := int(h.inviteFailLimiter.RetryAfter(inviteKey).Seconds())
			if retry < 1 {
				retry = 60
			}
			c.Header("Retry-After", strconv.Itoa(retry))
			c.Error(errors.Join(apperror.ErrTooManyRequests,
				errors.New("Terlalu banyak percobaan kode undangan yang gagal. Coba lagi beberapa menit lagi.")))
			return
		}
		if otpInviteCode == "" {
			if h.inviteFailLimiter != nil {
				h.inviteFailLimiter.Fail(inviteKey)
			}
			c.Error(ErrPendaftaranTertutup)
			return
		}
		if h.invites == nil {
			if h.inviteFailLimiter != nil {
				h.inviteFailLimiter.Fail(inviteKey)
			}
			if gateClosed {
				c.Error(ErrPendaftaranTertutup)
			} else {
				c.Error(service.ErrUndanganTidakSah)
			}
			return
		}
		type inviteChecker interface {
			Periksa(ctx context.Context, code string) (*dto.InvitePublic, error)
		}
		if checker, ok := h.invites.(inviteChecker); ok {
			if _, err := checker.Periksa(c.Request.Context(), otpInviteCode); err != nil {
				if h.inviteFailLimiter != nil {
					h.inviteFailLimiter.Fail(inviteKey)
				}
				c.Error(err)
				return
			}
		}
	}

	res, err := h.registrationOTP.RequestOTP(c.Request.Context(), req.Email)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Kode OTP dikirim ke email Anda", res)
}

// VerifyRegisterOTP menangani POST /api/v1/auth/register/otp/verify.
func (h *AuthHandler) VerifyRegisterOTP(c *gin.Context) {
	if h.registrationOTP == nil {
		c.Error(apperror.ErrNotFound)
		return
	}
	var req dto.RegisterOTPVerifyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.registrationOTP.VerifyOTP(c.Request.Context(), req.Email, req.Code)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Email berhasil diverifikasi", res)
}

// Register menangani POST /api/v1/auth/register.
func (h *AuthHandler) Register(c *gin.Context) {
	var req dto.RegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}

	// Pada alur 2 langkah, Turnstile sudah diverifikasi saat meminta OTP email.
	// Untuk permintaan langsung tanpa signup_token, tetap periksa Turnstile.
	hasSignupToken := h.registrationOTP != nil && strings.TrimSpace(req.SignupToken) != ""
	if !hasSignupToken && h.turnstile != nil && h.turnstile.Enabled() {
		if err := h.turnstile.Verify(c.Request.Context(), req.TurnstileToken, c.ClientIP()); err != nil {
			c.Error(httpx.WrapValidation(err.Error()))
			return
		}
	}

	// Selama gate tertutup, satu-satunya jalan masuk adalah tautan undangan.
	// Pada mode pre_register atau open, pendaftar yang membawa invite_code tetap
	// diproses lewat jalur undangan agar tier, durasi, dan bypass Pre-Register berlaku.
	// Percobaan kode undangan yang gagal dibatasi per IP untuk mencegah brute-force,
	// sementara anggota komunitas dengan kode sah tetap bisa mendaftar dari satu Wi-Fi.
	gateClosed := h.gateTertutup(c.Request.Context())
	code := strings.TrimSpace(req.InviteCode)
	if gateClosed || code != "" {
		inviteKey := "invite:" + c.ClientIP()
		if h.inviteFailLimiter != nil && h.inviteFailLimiter.Blocked(inviteKey) {
			retry := int(h.inviteFailLimiter.RetryAfter(inviteKey).Seconds())
			if retry < 1 {
				retry = 60
			}
			c.Header("Retry-After", strconv.Itoa(retry))
			c.Error(errors.Join(apperror.ErrTooManyRequests,
				errors.New("Terlalu banyak percobaan kode undangan yang gagal. Coba lagi beberapa menit lagi.")))
			return
		}
		if code == "" {
			if h.inviteFailLimiter != nil {
				h.inviteFailLimiter.Fail(inviteKey)
			}
			c.Error(ErrPendaftaranTertutup)
			return
		}
		if h.invites == nil {
			if gateClosed {
				c.Error(ErrPendaftaranTertutup)
			} else {
				c.Error(service.ErrUndanganTidakSah)
			}
			return
		}
		result, err := h.invites.Klaim(c.Request.Context(), code, req)
		if err != nil {
			if h.inviteFailLimiter != nil {
				h.inviteFailLimiter.Fail(inviteKey)
			}
			if h.logger != nil {
				h.logger.Warn("klaim undangan pendaftaran gagal",
					"ip", c.ClientIP(),
					"ua", c.Request.UserAgent(),
					"error", err.Error(),
				)
			}
			c.Error(err)
			return
		}
		if h.inviteFailLimiter != nil {
			h.inviteFailLimiter.Reset(inviteKey)
		}
		if hasSignupToken {
			if loginRes, ok := h.tryAutoLoginAfterRegister(c, result); ok {
				httpx.Created(c, "Akun berhasil dibuat lewat undangan", loginRes)
				return
			}
		}
		httpx.Created(c, "Akun berhasil dibuat lewat undangan", result)
		return
	}

	// Pendaftaran massal dari satu jaringan membebani database dan mengotori
	// data trial. Batasnya diperiksa sebelum akun dibuat.
	if h.registerLimiter != nil {
		email := strings.ToLower(strings.TrimSpace(req.Email))
		if ok, retry := h.registerLimiter.Allow(c.ClientIP(), email); !ok {
			c.Header("Retry-After", strconv.Itoa(retry))
			c.Error(errors.Join(apperror.ErrTooManyRequests,
				errors.New("Terlalu banyak pendaftaran dari jaringan ini. Coba lagi nanti.")))
			return
		}
	}

	result, err := h.authService.Register(c.Request.Context(), req)
	if err != nil {
		c.Error(err)
		return
	}
	if h.registerLimiter != nil {
		h.registerLimiter.Record(c.ClientIP(), strings.ToLower(strings.TrimSpace(req.Email)))
	}
	if hasSignupToken {
		if loginRes, ok := h.tryAutoLoginAfterRegister(c, result); ok {
			httpx.Created(c, "Akun berhasil dibuat", loginRes)
			return
		}
	}
	httpx.Created(c, "Akun berhasil dibuat", result)
}

func (h *AuthHandler) tryAutoLoginAfterRegister(c *gin.Context, user *dto.UserResponse) (*dto.LoginResponse, bool) {
	if user == nil || user.ID == "" {
		return nil, false
	}
	type sessionIssuerAfterRegister interface {
		IssueSessionForUser(ctx context.Context, userID string, device service.LoginContext) (*dto.LoginResponse, error)
	}
	issuer, ok := h.authService.(sessionIssuerAfterRegister)
	if !ok {
		return nil, false
	}
	deviceID, _ := h.cookies.EnsureDeviceID(c)
	prevSessionID, _ := h.currentCookieSession(c)
	loginRes, err := issuer.IssueSessionForUser(c.Request.Context(), user.ID, service.LoginContext{
		UserAgent:         c.Request.UserAgent(),
		DeviceID:          deviceID,
		PreviousSessionID: prevSessionID,
	})
	if err != nil {
		return nil, false
	}
	expiresAt, err := time.Parse(time.RFC3339, loginRes.ExpiresAt)
	if err != nil {
		return nil, false
	}
	if err := h.issueCookies(c, loginRes.Token, expiresAt); err != nil {
		return nil, false
	}
	loginRes.Token = ""
	return loginRes, true
}

// Login menangani POST /api/v1/auth/login dengan batas percobaan.
//
// Batas dihitung per email + IP: penyerang tidak bisa mengunci akun orang lain
// hanya dengan menebak dari jaringannya sendiri (plans/12 par 4.1).
func (h *AuthHandler) Login(c *gin.Context) {
	var req dto.LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}

	key := c.ClientIP() + "|" + strings.ToLower(req.Identifier)
	if h.limiter != nil && h.limiter.Blocked(key) {
		c.Error(apperror.ErrTooManyRequests)
		return
	}

	var (
		result *dto.LoginResponse
		err    error
	)
	type deviceLoginService interface {
		LoginWithDevice(ctx context.Context, req dto.LoginRequest, device service.LoginContext) (*dto.LoginResponse, error)
	}
	if withDevice, ok := h.authService.(deviceLoginService); ok {
		deviceID, _ := h.cookies.EnsureDeviceID(c)
		prevSessionID, _ := h.currentCookieSession(c)
		result, err = withDevice.LoginWithDevice(c.Request.Context(), req, service.LoginContext{
			UserAgent:         c.Request.UserAgent(),
			DeviceID:          deviceID,
			PreviousSessionID: prevSessionID,
		})
	} else {
		result, err = h.authService.Login(c.Request.Context(), req)
	}
	if err != nil {
		if h.limiter != nil {
			h.limiter.Fail(key)
		}
		c.Error(err)
		return
	}

	if h.limiter != nil {
		h.limiter.Reset(key)
	}

	if result.Step == string(service.StepTwoFactor) {
		result.Token = ""
		httpx.OK(c, "Verifikasi dua langkah diperlukan", result)
		return
	}

	expiresAt, err := time.Parse(time.RFC3339, result.ExpiresAt)
	if err != nil {
		c.Error(err)
		return
	}
	if err := h.issueCookies(c, result.Token, expiresAt); err != nil {
		c.Error(err)
		return
	}

	// Token tidak ikut dikirim: satu-satunya tempat menyimpannya adalah cookie.
	result.Token = ""
	httpx.OK(c, "Berhasil masuk", result)
}

// VerifyTwoFactor menangani POST /api/v1/auth/verify-2fa.
// Cookie sesi baru ditulis setelah kode terbukti sah.
func (h *AuthHandler) VerifyTwoFactor(c *gin.Context) {
	var req dto.VerifyTwoFactorRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}

	deviceID, _ := h.cookies.EnsureDeviceID(c)
	prevSessionID, _ := h.currentCookieSession(c)
	result, err := h.authService.VerifyTwoFactor(c.Request.Context(), req, service.LoginContext{
		UserAgent:         c.Request.UserAgent(),
		DeviceID:          deviceID,
		PreviousSessionID: prevSessionID,
	})
	if err != nil {
		c.Error(err)
		return
	}

	expiresAt, err := time.Parse(time.RFC3339, result.ExpiresAt)
	if err != nil {
		c.Error(err)
		return
	}
	if err := h.issueCookies(c, result.Token, expiresAt); err != nil {
		c.Error(err)
		return
	}

	result.Token = ""
	httpx.OK(c, "Berhasil masuk", result)
}

// Logout menangani POST /api/v1/auth/logout dengan mencabut sesi di DB lalu
// menghapus kedua cookie sesi & CSRF (cookie device_id tetap dipertahankan).
func (h *AuthHandler) Logout(c *gin.Context) {
	if h.revoker != nil {
		if sid, uid := h.currentCookieSession(c); sid != "" && uid != "" {
			// Best-effort: kegagalan cabut DB tidak boleh menahan pembersihan cookie.
			_ = h.revoker.Revoke(c.Request.Context(), sid, uid)
		}
	}
	h.cookies.Clear(c)
	httpx.OK(c, "Berhasil keluar", gin.H{"logged_out": true})
}

// CSRF menangani GET /api/v1/auth/csrf untuk menerbitkan token bagi klien
// yang membuka aplikasi dengan sesi yang masih berlaku.
func (h *AuthHandler) CSRF(c *gin.Context) {
	value, err := h.cookies.RotateCSRF(c, time.Now().UTC().Add(h.jwtExpiry))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Token CSRF", gin.H{"csrf_token": value})
}

// Profile menangani GET /api/v1/me.
func (h *AuthHandler) Profile(c *gin.Context) {
	result, err := h.authService.Profile(c.Request.Context(), middleware.CurrentUserID(c))
	if err != nil {
		if err == apperror.ErrNotFound {
			c.Error(apperror.ErrUnauthorized)
			return
		}
		c.Error(err)
		return
	}

	httpx.OK(c, "Profil akun", result)
}

// UpdateProfile menangani PATCH /api/v1/me/profile.
func (h *AuthHandler) UpdateProfile(c *gin.Context) {
	var req dto.UpdateProfileRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	result, err := h.authService.UpdateProfile(c.Request.Context(), middleware.CurrentUserID(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Profil akun diperbarui", result)
}

// SetIdleWarning menangani PATCH /api/v1/me/idle-warning.
func (h *AuthHandler) SetIdleWarning(c *gin.Context) {
	var req struct {
		Enabled *bool `json:"enabled" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	if err := h.authService.SetIdleWarning(c.Request.Context(), middleware.CurrentUserID(c), *req.Enabled); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Preferensi peringatan diam diperbarui", gin.H{"idle_warning": *req.Enabled})
}

// ChangePassword menangani POST /api/v1/me/password.
// Semua sesi dicabut, jadi cookie perangkat ini ikut dibersihkan.
func (h *AuthHandler) ChangePassword(c *gin.Context) {
	var req dto.ChangePasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}

	if err := h.authService.ChangePassword(c.Request.Context(), middleware.CurrentUserID(c), req); err != nil {
		c.Error(err)
		return
	}

	h.cookies.Clear(c)
	httpx.OK(c, "Password diperbarui. Silakan masuk lagi.", gin.H{"re_login_required": true})
}

// LogoutAll menangani POST /api/v1/me/logout-all.
func (h *AuthHandler) LogoutAll(c *gin.Context) {
	if err := h.authService.LogoutAll(c.Request.Context(), middleware.CurrentUserID(c)); err != nil {
		c.Error(err)
		return
	}

	h.cookies.Clear(c)
	httpx.OK(c, "Berhasil keluar dari semua perangkat", gin.H{"logged_out": true})
}

func (h *AuthHandler) issueCookies(c *gin.Context, token string, expiresAt time.Time) error {
	h.cookies.SetSession(c, token, expiresAt)
	_, err := h.cookies.RotateCSRF(c, expiresAt)
	return err
}
