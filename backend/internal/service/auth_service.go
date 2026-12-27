package service

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"ila/backend/internal/authstate"
	"ila/backend/internal/config"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/settings"
	"ila/backend/internal/timezone"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/emailguard"
	"ila/backend/pkg/utils"
)

// UsernameChangeCooldown adalah jeda minimum sebelum nama pengguna boleh diubah lagi.
const UsernameChangeCooldown = 30 * 24 * time.Hour

// AuthService menangani pendaftaran dan masuk akun.
type AuthService interface {
	Register(ctx context.Context, req dto.RegisterRequest) (*dto.UserResponse, error)
	Login(ctx context.Context, req dto.LoginRequest) (*dto.LoginResponse, error)
	Profile(ctx context.Context, userID string) (*dto.UserResponse, error)
	// UpdateProfile memperbarui nama pengguna akun dengan jeda 30 hari.
	UpdateProfile(ctx context.Context, userID string, req dto.UpdateProfileRequest) (*dto.UserResponse, error)
	// ChangePassword mencabut semua sesi lain setelah password berganti.
	ChangePassword(ctx context.Context, userID string, req dto.ChangePasswordRequest) error
	// LogoutAll menaikkan session_version sehingga semua token lama ditolak.
	LogoutAll(ctx context.Context, userID string) error
	// SetIdleWarning mengatur apakah modal "masih di sini?" tampil.
	SetIdleWarning(ctx context.Context, userID string, enabled bool) error
	// VerifyTwoFactor menuntaskan masuk setelah kode 2FA diperiksa.
	VerifyTwoFactor(ctx context.Context, req dto.VerifyTwoFactorRequest, device LoginContext) (*dto.LoginResponse, error)
}

// SessionRecorder mencatat sesi baru agar user bisa melihat daftarnya.
// Opsional: bila nil, login tetap berjalan seperti sebelumnya.
type SessionRecorder interface {
	Record(ctx context.Context, userID, tokenID, scope, userAgent, ipHash string, expiresAt time.Time) (string, error)
}

type authService struct {
	userRepo    UserRepository
	auditRepo   AuditRepository
	tokenIssuer TokenIssuer
	sessions    SessionRecorder
	// legal memvalidasi centang Syarat & Ketentuan dan mencatat persetujuan.
	legal LegalSignupRecorder
	// signupSubscriber menyiapkan langganan default saat pendaftaran baru.
	signupSubscriber UserSignupSubscriber
	// registrationOTP memverifikasi token hasil OTP email pada pendaftaran baru.
	registrationOTP RegistrationOTPVerifier
	// accessModeReader menentukan asal pendaftaran (pre_register vs public).
	accessModeReader func(context.Context) string
	// tierFeatures membaca kuota efektif tier dari katalog paket admin.
	tierFeatures TierFeatureReader
	// promoPairs membaca pembatasan pair sementara dari kupon promo aktif.
	promoPairs PromoPairRestrictionReader
	// gate & challenges membuat 2FA opsional untuk user.
	gate       TwoFactorGate
	challenges *challengeService
	now        func() time.Time
}

// NewAuthService merangkai layanan akun.
func NewAuthService(userRepo UserRepository, auditRepo AuditRepository, tokenIssuer TokenIssuer) AuthService {
	return &authService{
		userRepo:    userRepo,
		auditRepo:   auditRepo,
		tokenIssuer: tokenIssuer,
		now:         func() time.Time { return time.Now().UTC() },
	}
}

// LegalSignupRecorder memvalidasi dan mencatat persetujuan saat mendaftar.
type LegalSignupRecorder interface {
	RequireSignup(req dto.RegisterRequest) error
	AcceptSignup(ctx context.Context, userID string, meta AcceptanceMeta) error
}

// UserSignupSubscriber menyiapkan langganan pair bawaan saat pendaftaran.
type UserSignupSubscriber interface {
	SubscribeDefaults(ctx context.Context, userID string) error
}

// RegistrationOTPVerifier mengonsumsi token pendaftaran sekali pakai hasil OTP email.
type RegistrationOTPVerifier interface {
	ConsumeSignupToken(ctx context.Context, email, signupToken string) error
}

// WithRegistrationOTP mewajibkan verifikasi OTP email dan aturan sandi baru saat daftar.
func WithRegistrationOTP(s AuthService, verifier RegistrationOTPVerifier) AuthService {
	if svc, ok := s.(*authService); ok {
		svc.registrationOTP = verifier
	}
	return s
}

// WithAccessModeReader memasang pembaca mode akses efektif agar pendaftar saat
// pre_register ditandai sumbernya secara permanen.
func WithAccessModeReader(s AuthService, reader func(context.Context) string) AuthService {
	if svc, ok := s.(*authService); ok {
		svc.accessModeReader = reader
	}
	return s
}

// WithTierFeatures memasang pembaca fitur paket agar profil user membawa batas
// watchlist efektif (max_symbols) yang dikelola admin secara dinamis.
func WithTierFeatures(s AuthService, reader TierFeatureReader) AuthService {
	if svc, ok := s.(*authService); ok {
		svc.tierFeatures = reader
	}
	return s
}

// WithAuthPromoPairReader memasang pembaca pembatasan pair promo dari kupon aktif.
func WithAuthPromoPairReader(s AuthService, reader PromoPairRestrictionReader) AuthService {
	if svc, ok := s.(*authService); ok {
		svc.promoPairs = reader
	}
	return s
}

// WithTwoFactor menambahkan 2FA opsional ke pintu masuk user.
func WithTwoFactor(s AuthService, gate TwoFactorGate, challenges ChallengeRepository) AuthService {
	if svc, ok := s.(*authService); ok && gate != nil && challenges != nil {
		svc.gate = gate
		svc.challenges = newChallengeService(challenges, gate)
		// Jam disamakan agar masa berlaku tantangan dihitung konsisten.
		svc.challenges.setClock(svc.now)
	}
	return s
}

// WithLegal menghubungkan layanan legal ke alur pendaftaran.
func WithLegal(s AuthService, recorder LegalSignupRecorder) AuthService {
	if svc, ok := s.(*authService); ok {
		svc.legal = recorder
	}
	return s
}

// WithSessionRecorder menambahkan pencatatan sesi ke layanan autentikasi.
func WithSessionRecorder(s AuthService, recorder SessionRecorder) AuthService {
	if svc, ok := s.(*authService); ok {
		svc.sessions = recorder
	}
	return s
}

// WithSignupSubscriber menghubungkan layanan langganan bawaan ke alur pendaftaran.
func WithSignupSubscriber(s AuthService, subscriber UserSignupSubscriber) AuthService {
	if svc, ok := s.(*authService); ok {
		svc.signupSubscriber = subscriber
	}
	return s
}

// LoginContext membawa informasi perangkat untuk pencatatan sesi.
type LoginContext struct {
	UserAgent         string
	IPHash            string
	DeviceID          string
	PreviousSessionID string
}

type deviceSessionRecorder interface {
	RecordDevice(ctx context.Context, in SessionRecordInput) (string, error)
}

type sessionBulkRevoker interface {
	RevokeAll(ctx context.Context, userID, scope string) error
}

func (s *authService) Register(ctx context.Context, req dto.RegisterRequest) (*dto.UserResponse, error) {
	// Persetujuan legal diperiksa sebelum menyentuh database: mendaftar tanpa
	// centang bukan kesalahan yang bisa diperbaiki setelah akun dibuat.
	if s.legal != nil {
		if err := s.legal.RequireSignup(req); err != nil {
			return nil, err
		}
	}

	email := normalizeEmail(req.Email)
	if emailguard.IsDisposable(email) {
		return nil, validation("gunakan alamat email pribadi yang aktif, bukan layanan email sementara")
	}
	username := normalizeUsername(req.Username)
	requireOTP := s.registrationOTP != nil
	if requireOTP || strings.TrimSpace(req.Name) == "" {
		if username == "" {
			return nil, validation("username wajib diisi")
		}
	}
	if username != "" {
		if !isValidUsername(username) {
			if requireOTP {
				return nil, validation("username hanya boleh memuat huruf kecil, angka, titik, garis bawah, atau strip (3-32 karakter)")
			}
			return nil, apperror.ErrBadRequest
		}
	}
	if requireOTP || strings.TrimSpace(req.SignupToken) != "" {
		if err := ValidateRegistrationPassword(req.Password); err != nil {
			return nil, err
		}
	}

	_, err := s.userRepo.FindByEmail(ctx, email)
	if err == nil {
		return nil, apperror.ErrAlreadyExists
	}
	if err != apperror.ErrNotFound {
		return nil, err
	}

	// Username diperiksa terpisah karena kolomnya bisa kosong: baris tanpa
	// username tidak boleh dianggap bentrok satu sama lain.
	if username != "" {
		_, err := s.userRepo.FindByUsername(ctx, username)
		if err == nil {
			if requireOTP {
				return nil, errors.Join(apperror.ErrAlreadyExists, errors.New("Username sudah digunakan. Pilih username lain."))
			}
			return nil, apperror.ErrAlreadyExists
		}
		if err != apperror.ErrNotFound {
			return nil, err
		}
	}

	// Konsumsi token OTP paling akhir setelah seluruh validasi lain lulus agar
	// pengguna tidak perlu mengulang OTP bila hanya salah pilih username.
	otpVerified := false
	if requireOTP {
		if err := s.registrationOTP.ConsumeSignupToken(ctx, email, req.SignupToken); err != nil {
			return nil, err
		}
		otpVerified = true
	}

	hash, err := utils.HashPassword(req.Password)
	if err != nil {
		return nil, err
	}

	now := s.now()
	displayName := strings.TrimSpace(req.Name)
	if displayName == "" {
		displayName = username
	}
	var verifiedAt *time.Time
	if otpVerified {
		t := now
		verifiedAt = &t
	}
	regSource := model.RegistrationSourcePublic
	if s.accessModeReader != nil && s.accessModeReader(ctx) == settings.AccessModePreRegister {
		regSource = model.RegistrationSourcePreRegister
	}
	user := &model.User{
		Name:               displayName,
		Username:           username,
		Phone:              normalizePhone(req.Phone),
		Email:              email,
		EmailVerifiedAt:    verifiedAt,
		PasswordHash:       hash,
		Role:               string(config.RoleUser),
		Tier:               string(config.TierFree),
		Status:             "active",
		RegistrationSource: regSource,
		NotifyEnabled:      true,
	}
	user.CreatedAt = now
	user.UpdatedAt = now

	if err := s.userRepo.Create(ctx, user); err != nil {
		return nil, err
	}

	s.recordAudit(ctx, user.ID, "auth.register", "user", user.ID)

	// Persetujuan dicatat setelah akun ada. Kegagalan di sini tidak
	// menggagalkan pendaftaran, tetapi tercatat untuk ditindaklanjuti.
	if s.legal != nil {
		if err := s.legal.AcceptSignup(ctx, user.ID, AcceptanceMeta{}); err != nil {
			s.recordAudit(ctx, user.ID, "auth.legal_record_failed", "user", user.ID)
		}
	}

	// Siapkan langganan pair utama bawaan agar dashboard radar langsung aktif
	if s.signupSubscriber != nil {
		if err := s.signupSubscriber.SubscribeDefaults(ctx, user.ID); err != nil {
			s.recordAudit(ctx, user.ID, "auth.signup_subscription_failed", "user", user.ID)
		}
	}

	return toUserResponseAt(user, s.now()), nil
}

// RememberMeSessionTTL adalah masa berlaku sesi saat user mencentang
// "Ingat perangkat ini" di halaman login.
const RememberMeSessionTTL = 30 * 24 * time.Hour

// Login dengan pencatatan perangkat kosong; dipakai pemanggil lama.
func (s *authService) Login(ctx context.Context, req dto.LoginRequest) (*dto.LoginResponse, error) {
	return s.LoginWithDevice(ctx, req, LoginContext{})
}

// LoginWithDevice mencatat sesi perangkat baru agar bisa dilihat dan dicabut.
func (s *authService) LoginWithDevice(ctx context.Context, req dto.LoginRequest, device LoginContext) (*dto.LoginResponse, error) {
	user, err := s.userRepo.FindByIdentifier(ctx, normalizeIdentifier(req.Identifier))
	if err != nil {
		if err == apperror.ErrNotFound {
			// Pesan sengaja sama dengan password salah agar tidak membocorkan
			// akun mana yang terdaftar.
			return nil, apperror.ErrUnauthorized
		}
		return nil, err
	}

	if user.Status != "active" {
		return nil, apperror.ErrForbidden
	}

	if !utils.ComparePassword(user.PasswordHash, req.Password) {
		s.recordAudit(ctx, user.ID, "auth.login_failed", "user", user.ID)
		return nil, apperror.ErrUnauthorized
	}

	// 2FA opsional: bila aktif, sesi belum terbit sampai kode diverifikasi.
	pending, err := requireTwoFactor(ctx, s.gate, s.challenges, user.ID, PurposeUser)
	if err != nil {
		return nil, err
	}
	if pending.Step == StepTwoFactor {
		detail := newTwoFactorRequired(pending)
		return &dto.LoginResponse{
			Step:        detail.Step,
			ChallengeID: detail.ChallengeID,
			ExpiresAt:   detail.ExpiresAt,
			ExpiresIn:   detail.ExpiresIn,
			User:        *toUserResponseAt(user, s.now()),
		}, nil
	}

	return s.issueSession(ctx, user, device, req.RememberMe)
}

// IssueSessionForUser menerbitkan sesi langsung setelah pendaftaran ber-OTP selesai.
func (s *authService) IssueSessionForUser(ctx context.Context, userID string, device LoginContext) (*dto.LoginResponse, error) {
	user, err := s.userRepo.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if user.Status != "active" {
		return nil, apperror.ErrForbidden
	}
	return s.issueSession(ctx, user, device, true)
}

// VerifyTwoFactor menuntaskan masuk user setelah kode 2FA diperiksa.
func (s *authService) VerifyTwoFactor(ctx context.Context, req dto.VerifyTwoFactorRequest, device LoginContext) (*dto.LoginResponse, error) {
	if s.challenges == nil {
		return nil, apperror.ErrUnauthorized
	}

	owner, err := s.challenges.Owner(ctx, req.ChallengeID, PurposeUser)
	if err != nil {
		return nil, err
	}

	if err := s.challenges.Redeem(ctx, req.ChallengeID, owner, PurposeUser, req.Code); err != nil {
		return nil, err
	}

	user, err := s.userRepo.FindByID(ctx, owner)
	if err != nil {
		return nil, apperror.ErrUnauthorized
	}
	// Keadaan akun bisa berubah selama tantangan berjalan.
	if !authstate.CanUsePlatform(user.Status) {
		return nil, apperror.ErrForbidden
	}

	return s.issueSession(ctx, user, device, req.RememberMe)
}

func (s *authService) sessionTTL(rememberMe bool) time.Duration {
	base := s.tokenIssuer.TTL()
	if rememberMe && RememberMeSessionTTL > base {
		return RememberMeSessionTTL
	}
	return base
}

// issueSession menerbitkan token user beserta data akunnya.
func (s *authService) issueSession(ctx context.Context, user *model.User, device LoginContext, rememberMe bool) (*dto.LoginResponse, error) {
	ttl := s.sessionTTL(rememberMe)
	expiresAt := s.now().Add(ttl)

	sessionID := ""
	if s.sessions != nil {
		var (
			id  string
			err error
		)
		if dr, ok := s.sessions.(deviceSessionRecorder); ok {
			id, err = dr.RecordDevice(ctx, SessionRecordInput{
				UserID:            user.ID,
				Scope:             utils.ScopeUser,
				DeviceID:          device.DeviceID,
				PreviousSessionID: device.PreviousSessionID,
				UserAgent:         device.UserAgent,
				IPHash:            device.IPHash,
				ExpiresAt:         expiresAt,
			})
		} else {
			id, err = s.sessions.Record(ctx, user.ID, "", utils.ScopeUser, device.UserAgent, device.IPHash, expiresAt)
		}
		if err != nil {
			s.recordAudit(ctx, user.ID, "auth.session_record_failed", "user", user.ID)
		} else {
			sessionID = id
		}
	}

	token, expiresAt, err := s.tokenIssuer.IssueWithClaims(utils.Claims{
		UserID:    user.ID,
		Role:      user.Role,
		Scope:     utils.ScopeUser,
		Session:   user.SessionVersion,
		SessionID: sessionID,
		TTL:       ttl,
	})
	if err != nil {
		return nil, err
	}

	if err := s.userRepo.UpdateLastLogin(ctx, user.ID, s.now()); err != nil {
		return nil, err
	}

	s.recordAudit(ctx, user.ID, "auth.login", "user", user.ID)

	userResp := toUserResponseAt(user, s.now())
	userResp.MaxSymbols = s.resolveMaxSymbols(ctx, userResp.Tier)
	userResp.PromoPairRestriction = s.resolvePromoPairRestriction(ctx, user, userResp.Tier)

	return &dto.LoginResponse{
		Step:      string(StepComplete),
		Token:     token,
		SessionID: sessionID,
		ExpiresAt: expiresAt.Format(time.RFC3339),
		User:      *userResp,
	}, nil
}

func (s *authService) Profile(ctx context.Context, userID string) (*dto.UserResponse, error) {
	user, err := s.userRepo.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	resp := toUserResponseAt(user, s.now())
	resp.MaxSymbols = s.resolveMaxSymbols(ctx, resp.Tier)
	resp.PromoPairRestriction = s.resolvePromoPairRestriction(ctx, user, resp.Tier)
	return resp, nil
}

func (s *authService) resolvePromoPairRestriction(ctx context.Context, user *model.User, tier string) *dto.PromoPairRestrictionResponse {
	if s.promoPairs == nil || user == nil || promoPairBypassed(user.Role, tier) {
		return nil
	}
	res, err := s.promoPairs.ActivePromoPairRestriction(ctx, user.ID, s.now())
	if err != nil || res == nil || len(res.AllowedPairs) == 0 {
		return nil
	}
	out := &dto.PromoPairRestrictionResponse{
		CouponCode:   res.CouponCode,
		AllowedPairs: res.AllowedPairs,
	}
	if res.LockedUntil != nil && !res.LockedUntil.IsZero() {
		v := res.LockedUntil.UTC().Format(time.RFC3339)
		out.LockedUntil = &v
	}
	return out
}

func promoPairBypassed(role, tier string) bool {
	r := strings.ToLower(strings.TrimSpace(role))
	if r == "admin" || r == "superadmin" {
		return true
	}
	return strings.EqualFold(strings.TrimSpace(tier), model.TierPioneer)
}

func (s *authService) resolveMaxSymbols(ctx context.Context, tier string) int {
	fallback := model.DefaultTierMaxSymbols(tier)
	if s.tierFeatures == nil {
		return fallback
	}
	raw := s.tierFeatures.Feature(ctx, tier, model.FeatureMaxSymbols, strconv.Itoa(fallback))
	v, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || v < -1 || v == 0 {
		return fallback
	}
	return v
}

func (s *authService) UpdateProfile(ctx context.Context, userID string, req dto.UpdateProfileRequest) (*dto.UserResponse, error) {
	user, err := s.userRepo.FindByID(ctx, userID)
	if err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return nil, apperror.ErrUnauthorized
		}
		return nil, err
	}

	username := normalizeUsername(req.Username)
	if !isValidUsername(username) {
		return nil, validation("nama pengguna harus 3-32 karakter (huruf kecil, angka, titik, garis bawah, atau strip)")
	}
	if username == user.Username {
		return toUserResponseAt(user, s.now()), nil
	}

	now := s.now()
	if user.UsernameUpdatedAt != nil {
		nextAllowed := user.UsernameUpdatedAt.Add(UsernameChangeCooldown)
		if now.Before(nextAllowed) {
			nextWIB := nextAllowed.In(timezone.WIB).Format("02 Jan 2006")
			return nil, validation(fmt.Sprintf("nama pengguna hanya dapat diubah 30 hari sekali. Dapat diubah lagi pada %s", nextWIB))
		}
	}

	if existing, err := s.userRepo.FindByUsername(ctx, username); err == nil && existing != nil && existing.ID != user.ID {
		return nil, validation("nama pengguna sudah dipakai akun lain")
	} else if err != nil && !errors.Is(err, apperror.ErrNotFound) {
		return nil, err
	}

	user.Username = username
	updatedAt := now
	user.UsernameUpdatedAt = &updatedAt
	if err := s.userRepo.Update(ctx, user); err != nil {
		if errors.Is(err, apperror.ErrAlreadyExists) {
			return nil, validation("nama pengguna sudah dipakai akun lain")
		}
		return nil, err
	}

	s.recordAudit(ctx, user.ID, "user.username_updated", "user", user.ID)
	return toUserResponseAt(user, now), nil
}

// SetIdleWarning hanya mengubah tampilan peringatan. Batas diam di server
// tidak ikut berubah: mematikannya tidak memperpanjang sesi (plans/23 §5).
func (s *authService) SetIdleWarning(ctx context.Context, userID string, enabled bool) error {
	user, err := s.userRepo.FindByID(ctx, userID)
	if err != nil {
		return err
	}
	user.IdleWarning = enabled
	return s.userRepo.Update(ctx, user)
}

func (s *authService) recordAudit(ctx context.Context, userID, event, entity, entityID string) {
	_ = s.auditRepo.Record(ctx, &model.AuditLog{
		UserID:    userID,
		Event:     event,
		Entity:    entity,
		EntityID:  entityID,
		CreatedAt: s.now(),
	})
}

func normalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

// normalizeIdentifier menyiapkan email atau username untuk pencarian.
// Keduanya disimpan huruf kecil, jadi satu bentuk normal berlaku untuk dua.
func normalizeIdentifier(identifier string) string {
	return strings.ToLower(strings.TrimSpace(identifier))
}

// normalizeUsername membuang pengubah yang sering terketik saat menyalin.
func normalizeUsername(username string) string {
	return strings.ToLower(strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(username), "@")))
}

// isValidUsername membatasi ke huruf, angka, titik, garis bawah, dan strip.
// Spasi dan simbol bebas ditolak karena akan membingungkan saat masuk.
func isValidUsername(username string) bool {
	if len(username) < 3 || len(username) > 32 {
		return false
	}
	for _, r := range username {
		switch {
		case r >= 'a' && r <= 'z':
		case r >= '0' && r <= '9':
		case r == '.' || r == '_' || r == '-':
		default:
			return false
		}
	}
	return true
}

// normalizePhone menyisakan angka dan tanda + di depan. Nomor tidak dipakai
// untuk verifikasi, hanya untuk dihubungi admin, jadi format bebas diterima.
func normalizePhone(phone string) string {
	phone = strings.TrimSpace(phone)
	if phone == "" {
		return ""
	}

	var b strings.Builder
	for i, r := range phone {
		switch {
		case r >= '0' && r <= '9':
			b.WriteRune(r)
		case r == '+' && i == 0:
			b.WriteRune(r)
		}
	}
	return b.String()
}

func toUserResponseAt(user *model.User, now time.Time) *dto.UserResponse {
	var emailVerifiedAt *string
	if user.EmailVerifiedAt != nil {
		formatted := user.EmailVerifiedAt.UTC().Format(time.RFC3339)
		emailVerifiedAt = &formatted
	}
	var usernameUpdatedAt *string
	if user.UsernameUpdatedAt != nil {
		formatted := user.UsernameUpdatedAt.UTC().Format(time.RFC3339)
		usernameUpdatedAt = &formatted
	}
	tier := effectiveTier(user, now)
	var tierExpiresAt *string
	if tier != model.TierFree && tier != model.TierPioneer && user.TierExpiresAt != nil && user.TierExpiresAt.After(now) {
		formatted := user.TierExpiresAt.UTC().Format(time.RFC3339)
		tierExpiresAt = &formatted
	}
	return &dto.UserResponse{
		ID:                 user.ID,
		Name:               user.Name,
		Username:           user.Username,
		UsernameUpdatedAt:  usernameUpdatedAt,
		Email:              user.Email,
		Phone:              user.Phone,
		Role:               user.Role,
		Tier:               tier,
		TierExpiresAt:      tierExpiresAt,
		RegistrationSource: user.RegistrationSource,
		CanGenerateInvites: user.CanGenerateInvites,
		IdleWarning:        user.IdleWarning,
		EmailVerifiedAt:    emailVerifiedAt,
		CreatedAt:          user.CreatedAt.Format(time.RFC3339),
	}
}

// ChangePassword memverifikasi password lama, menyimpan hash baru, lalu
// mencabut semua sesi. Sesi perangkat ini ikut berakhir sehingga pengguna
// diminta masuk ulang dengan password baru.
func (s *authService) ChangePassword(ctx context.Context, userID string, req dto.ChangePasswordRequest) error {
	user, err := s.userRepo.FindByID(ctx, userID)
	if err != nil {
		if err == apperror.ErrNotFound {
			return apperror.ErrUnauthorized
		}
		return err
	}

	if !utils.ComparePassword(user.PasswordHash, req.CurrentPassword) {
		s.recordAudit(ctx, userID, "auth.password_failed", "user", userID)
		return apperror.ErrUnauthorized
	}

	if req.CurrentPassword == req.NewPassword {
		return errors.Join(apperror.ErrBadRequest, errors.New("password baru harus berbeda dari password lama"))
	}

	hash, err := utils.HashPassword(req.NewPassword)
	if err != nil {
		return err
	}

	if err := s.userRepo.UpdatePassword(ctx, userID, hash); err != nil {
		return err
	}
	if bulk, ok := s.sessions.(sessionBulkRevoker); ok {
		// Best-effort: session_version sudah naik sehingga token lama pasti ditolak;
		// penandaan revoked_at menjaga daftar perangkat tetap bersih.
		_ = bulk.RevokeAll(ctx, userID, "")
	}

	s.recordAudit(ctx, userID, "auth.password_change", "user", userID)
	return nil
}

// LogoutAll menaikkan session_version sehingga semua token lama ditolak.
func (s *authService) LogoutAll(ctx context.Context, userID string) error {
	if err := s.userRepo.RevokeSessions(ctx, userID); err != nil {
		return err
	}
	if bulk, ok := s.sessions.(sessionBulkRevoker); ok {
		_ = bulk.RevokeAll(ctx, userID, "")
	}
	s.recordAudit(ctx, userID, "auth.logout_all", "user", userID)
	return nil
}

// TerapkanUndangan menetapkan hak yang datang dari tautan undangan.
//
// Dipisahkan dari Register karena pendaftaran mandiri tidak memilikinya: tier
// dipilih admin saat membuat undangan, dan kepemilikan alamat surel sudah
// dibuktikan dengan memegang tautan yang dikirim ke alamat itu. Karena itu
// verifikasi surel dan onboarding ditandai selesai sekaligus.
func (s *authService) TerapkanUndangan(ctx context.Context, userID, tier string, durationDays int, at time.Time) error {
	user, err := s.userRepo.FindByID(ctx, userID)
	if err != nil {
		return err
	}
	user.Tier = tier
	user.RegistrationSource = model.RegistrationSourceInvite
	if tier != model.TierFree && tier != model.TierPioneer {
		started := at
		user.TierStartedAt = &started
		if durationDays > 0 {
			expires := at.AddDate(0, 0, durationDays)
			user.TierExpiresAt = &expires
		} else {
			user.TierExpiresAt = nil
		}
	} else {
		user.TierExpiresAt = nil
	}
	if user.EmailVerifiedAt == nil {
		user.EmailVerifiedAt = &at
	}
	user.OnboardingDone = true
	user.UpdatedAt = at
	if err := s.userRepo.Update(ctx, user); err != nil {
		return err
	}
	s.recordAudit(ctx, userID, "auth.invite_apply", "user", userID)
	return nil
}
