package handler

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/dto"
	"ila/backend/internal/middleware"
	"ila/backend/internal/service"
	"ila/backend/pkg/httpx"
)

const discordOAuthCookieName = "ila_discord_oauth"

type discordOAuthCookiePayload struct {
	State  string `json:"s"`
	UserID string `json:"u"`
	Next   string `json:"n"`
}

// DiscordLinkHandler menangani OAuth2 tautan akun Discord milik pengguna.
type DiscordLinkHandler struct {
	discord service.DiscordLinkService
	secure  bool
}

// NewDiscordLinkHandler merangkai handler tautan Discord.
func NewDiscordLinkHandler(discord service.DiscordLinkService, secureCookie bool) *DiscordLinkHandler {
	return &DiscordLinkHandler{
		discord: discord,
		secure:  secureCookie,
	}
}

// RegisterPublic memasang endpoint redirect callback dari Discord.
// Endpoint ini hanya meneruskan parameter code/state ke rute SPA pada origin
// yang sama agar cookie sesi SameSite=Strict dan proteksi CSRF tetap utuh.
func (h *DiscordLinkHandler) RegisterPublic(g *gin.RouterGroup) {
	g.GET("/me/discord/callback", h.RedirectCallback)
}

// RegisterUser memasang endpoint tautan Discord yang memerlukan sesi user aktif.
func (h *DiscordLinkHandler) RegisterUser(g *gin.RouterGroup) {
	g.GET("/me/discord/status", h.Status)
	g.GET("/me/discord/connect", h.Connect)
	g.POST("/me/discord/callback", h.CompleteCallback)
	g.POST("/me/discord/check-membership", h.CheckMembership)
	g.DELETE("/me/discord", h.Unlink)
}

func safeInternalNext(raw string) string {
	n := strings.TrimSpace(raw)
	if n == "" || !strings.HasPrefix(n, "/") || strings.HasPrefix(n, "//") {
		return "/pengaturan"
	}
	return n
}

func randomOAuthState() (string, error) {
	buf := make([]byte, 20)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

// Status menangani GET /api/v1/me/discord/status.
func (h *DiscordLinkHandler) Status(c *gin.Context) {
	res, err := h.discord.Status(c.Request.Context(), middleware.CurrentUserID(c), false)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Status tautan Discord", res)
}

// Connect menangani GET /api/v1/me/discord/connect?next=/langganan/bayar?...
func (h *DiscordLinkHandler) Connect(c *gin.Context) {
	state, err := randomOAuthState()
	if err != nil {
		c.Error(err)
		return
	}
	authURL, err := h.discord.AuthorizeURL(state)
	if err != nil {
		c.Error(err)
		return
	}

	payload, _ := json.Marshal(discordOAuthCookiePayload{
		State:  state,
		UserID: middleware.CurrentUserID(c),
		Next:   safeInternalNext(c.Query("next")),
	})
	encoded := base64.RawURLEncoding.EncodeToString(payload)
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     discordOAuthCookieName,
		Value:    encoded,
		Path:     "/",
		MaxAge:   600,
		HttpOnly: true,
		Secure:   h.secure,
		SameSite: http.SameSiteLaxMode,
	})

	httpx.OK(c, "URL otorisasi Discord", gin.H{"url": authURL})
}

// RedirectCallback menangani GET /api/v1/me/discord/callback dari Discord.
func (h *DiscordLinkHandler) RedirectCallback(c *gin.Context) {
	q := url.Values{}
	if errCode := strings.TrimSpace(c.Query("error")); errCode != "" {
		q.Set("error", errCode)
	} else {
		q.Set("code", strings.TrimSpace(c.Query("code")))
		q.Set("state", strings.TrimSpace(c.Query("state")))
	}
	targetPath := "/app/discord/callback"
	host := strings.ToLower(strings.TrimSpace(c.Request.Host))
	if idx := strings.IndexByte(host, ':'); idx >= 0 {
		host = host[:idx]
	}
	if strings.HasPrefix(host, "app.") {
		targetPath = "/discord/callback"
	}
	c.Redirect(http.StatusFound, targetPath+"?"+q.Encode())
}

// CompleteCallback menangani POST /api/v1/me/discord/callback dari halaman callback SPA.
func (h *DiscordLinkHandler) CompleteCallback(c *gin.Context) {
	var req dto.DiscordCallbackRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation("parameter otorisasi Discord tidak lengkap"))
		return
	}

	cookie, err := c.Request.Cookie(discordOAuthCookieName)
	// Hapus cookie state sekali pakai sesegera mungkin.
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     discordOAuthCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   h.secure,
		SameSite: http.SameSiteLaxMode,
	})
	if err != nil || strings.TrimSpace(cookie.Value) == "" {
		c.Error(httpx.WrapValidation("sesi tautan Discord sudah kedaluwarsa, silakan ulangi dari awal"))
		return
	}

	raw, decErr := base64.RawURLEncoding.DecodeString(cookie.Value)
	if decErr != nil {
		c.Error(httpx.WrapValidation("sesi tautan Discord tidak valid"))
		return
	}
	var saved discordOAuthCookiePayload
	if err := json.Unmarshal(raw, &saved); err != nil {
		c.Error(httpx.WrapValidation("sesi tautan Discord tidak valid"))
		return
	}

	userID := middleware.CurrentUserID(c)
	if saved.State == "" || saved.State != strings.TrimSpace(req.State) || saved.UserID != userID {
		c.Error(httpx.WrapValidation("verifikasi keamanan tautan Discord gagal, silakan ulangi"))
		return
	}

	status, err := h.discord.CompleteLink(c.Request.Context(), userID, req.Code)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Akun Discord berhasil ditautkan", dto.DiscordCallbackResponse{
		Next:   safeInternalNext(saved.Next),
		Status: *status,
	})
}

// CheckMembership menangani POST /api/v1/me/discord/check-membership.
func (h *DiscordLinkHandler) CheckMembership(c *gin.Context) {
	res, err := h.discord.Status(c.Request.Context(), middleware.CurrentUserID(c), true)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Keanggotaan server Discord diperbarui", res)
}

// Unlink menangani DELETE /api/v1/me/discord.
func (h *DiscordLinkHandler) Unlink(c *gin.Context) {
	if err := h.discord.Unlink(c.Request.Context(), middleware.CurrentUserID(c)); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Tautan akun Discord diputus", nil)
}
