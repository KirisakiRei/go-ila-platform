package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/authz"
	"ila/backend/internal/dto"
	"ila/backend/internal/middleware"
	"ila/backend/internal/repository"
	"ila/backend/internal/service"
	"ila/backend/pkg/httpx"
)

// AdminSystemHandler adalah pintu HTTP pengaturan sistem dan operasional.
type AdminSystemHandler struct {
	flags          service.AdminSystemService
	ops            service.AdminSystemOps
	public         service.PublicStatusService
	discord        service.AdminDiscordService
	servers        service.ServerMetricService
	clientVersions service.AdminClientVersionService
	backup         *AdminBackupHandler
}

// NewAdminSystemHandler merangkai handler sistem.
func NewAdminSystemHandler(flags service.AdminSystemService, ops service.AdminSystemOps, public service.PublicStatusService) *AdminSystemHandler {
	return &AdminSystemHandler{flags: flags, ops: ops, public: public}
}

// WithDiscord memasang layanan manajemen siaran sinyal Discord.
func (h *AdminSystemHandler) WithDiscord(discordSvc service.AdminDiscordService) *AdminSystemHandler {
	h.discord = discordSvc
	return h
}

// WithServerMetrics memasang layanan pembacaan metrik resource VPS 1 & VPS 2.
func (h *AdminSystemHandler) WithServerMetrics(serverSvc service.ServerMetricService) *AdminSystemHandler {
	h.servers = serverSvc
	return h
}

// WithClientVersions memasang layanan rekap versi klien (Desktop, MT5 EA, Android).
func (h *AdminSystemHandler) WithClientVersions(svc service.AdminClientVersionService) *AdminSystemHandler {
	h.clientVersions = svc
	return h
}

// WithBackup memasang handler backup & restore database (plans/41).
func (h *AdminSystemHandler) WithBackup(svc service.AdminBackupService) *AdminSystemHandler {
	if svc != nil {
		h.backup = NewAdminBackupHandler(svc)
	}
	return h
}

// Register memasang route pengaturan dan operasional.
// Ubah flag dan ubah mode dijaga superadmin lewat authz.SuperadminOnly.
func (h *AdminSystemHandler) Register(g *gin.RouterGroup, guard AdminGuard) {
	g.GET("/system", guard(http.MethodGet, "/system", authz.SystemView), h.Overview)
	g.GET("/system/engine", guard(http.MethodGet, "/system/engine", authz.SystemView), h.Engine)
	g.GET("/system/runner", guard(http.MethodGet, "/system/runner", authz.SystemView), h.Runner)
	g.GET("/system/brokers", guard(http.MethodGet, "/system/brokers", authz.SystemView), h.Brokers)
	if h.servers != nil {
		g.GET("/system/servers", guard(http.MethodGet, "/system/servers", authz.SystemView), h.Servers)
	}
	if h.clientVersions != nil {
		g.GET("/system/client-versions", guard(http.MethodGet, "/system/client-versions", authz.SystemView), h.ClientVersions)
	}
	g.GET("/system/settings", guard(http.MethodGet, "/system/settings", authz.SystemSettings), h.Settings)
	g.PUT("/system/settings/:key", guard(http.MethodPut, "/system/settings/:key", authz.SystemSettings), h.UpdateSetting)
	g.DELETE("/system/settings/:key", guard(http.MethodDelete, "/system/settings/:key", authz.SystemSettings), h.ResetSetting)
	g.GET("/system/ila3-beta-users", guard(http.MethodGet, "/system/ila3-beta-users", authz.SystemSettings), h.ListILA3BetaUsers)
	g.PUT("/system/ila3-beta-users", guard(http.MethodPut, "/system/ila3-beta-users", authz.SystemSettings), h.SetILA3BetaUser)

	g.PUT("/system/mode", guard(http.MethodPut, "/system/mode", authz.SystemMaintenance), h.ChangeMode)

	if h.discord != nil {
		g.GET("/system/discord", guard(http.MethodGet, "/system/discord", authz.SystemSettings), h.DiscordConfig)
		g.GET("/system/discord/broadcasts", guard(http.MethodGet, "/system/discord/broadcasts", authz.SystemSettings), h.DiscordBroadcasts)
		g.PUT("/system/discord", guard(http.MethodPut, "/system/discord", authz.SystemSettings), h.UpdateDiscordConfig)
		g.POST("/system/discord/test-signal", guard(http.MethodPost, "/system/discord/test-signal", authz.SystemSettings), h.TestDiscordSignal)
		g.POST("/system/discord/test-recap", guard(http.MethodPost, "/system/discord/test-recap", authz.SystemSettings), h.TestDiscordRecap)
		g.POST("/system/discord/sync-roles", guard(http.MethodPost, "/system/discord/sync-roles", authz.SystemSettings), h.SyncDiscordRoles)
	}

	if h.backup != nil {
		h.backup.Register(g, guard)
	}

	g.GET("/users/:id/support-notes", guard(http.MethodGet, "/users/:id/support-notes", authz.UserView), h.SupportNotes)
	g.POST("/users/:id/support-notes", guard(http.MethodPost, "/users/:id/support-notes", authz.UserEdit), h.AddSupportNote)
}

// Overview menangani GET /api/v1/admin/system.
func (h *AdminSystemHandler) Overview(c *gin.Context) {
	result, err := h.ops.Overview(c.Request.Context())
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Kondisi sistem", result)
}

// Engine menangani GET /api/v1/admin/system/engine.
func (h *AdminSystemHandler) Engine(c *gin.Context) {
	result, err := h.ops.EngineDetail(c.Request.Context())
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Kondisi engine", result)
}

// Runner menangani GET /api/v1/admin/system/runner.
func (h *AdminSystemHandler) Runner(c *gin.Context) {
	result, err := h.ops.RunnerDetail(c.Request.Context())
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Kondisi runner", result)
}

// Brokers menangani GET /api/v1/admin/system/brokers.
func (h *AdminSystemHandler) Brokers(c *gin.Context) {
	result, err := h.ops.BrokerDetail(c.Request.Context())
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Kesehatan akun broker", result)
}

// Servers menangani GET /api/v1/admin/system/servers?range=1d|7d|30d.
func (h *AdminSystemHandler) Servers(c *gin.Context) {
	result, err := h.servers.Query(c.Request.Context(), c.DefaultQuery("range", "1d"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Monitoring server VPS", result)
}

// ClientVersions menangani GET /api/v1/admin/system/client-versions.
func (h *AdminSystemHandler) ClientVersions(c *gin.Context) {
	q := dto.AdminClientVersionQuery{
		Pagination: parseAdminPagination(c),
		ClientType: c.Query("client_type"),
		Status:     c.Query("status"),
		OnlineOnly: c.Query("online_only") == "true" || c.Query("online_only") == "1",
		Search:     c.Query("q"),
	}
	result, meta, err := h.clientVersions.Report(c.Request.Context(), q)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OKWithMeta(c, "Ringkasan versi klien", result, meta)
}

// Settings menangani GET /api/v1/admin/system/settings.
func (h *AdminSystemHandler) Settings(c *gin.Context) {
	result, err := h.flags.Settings(c.Request.Context())
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Daftar flag sistem", result)
}

// UpdateSetting menangani PUT /api/v1/admin/system/settings/:key.
func (h *AdminSystemHandler) UpdateSetting(c *gin.Context) {
	var req dto.SystemSettingRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	result, err := h.flags.UpdateSetting(c.Request.Context(), actorOf(c), c.Param("key"), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Flag sistem diperbarui", result)
}

// ResetSetting menangani DELETE /api/v1/admin/system/settings/:key.
func (h *AdminSystemHandler) ResetSetting(c *gin.Context) {
	var req dto.SystemSettingRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	if err := h.flags.ResetSetting(c.Request.Context(), actorOf(c), c.Param("key"), req); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Flag dikembalikan ke nilai bawaan", nil)
}

// ListILA3BetaUsers menangani GET /api/v1/admin/system/ila3-beta-users.
func (h *AdminSystemHandler) ListILA3BetaUsers(c *gin.Context) {
	items, err := h.flags.ListILA3BetaUsers(c.Request.Context())
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Daftar allowlist beta ILA 3.0", items)
}

// SetILA3BetaUser menangani PUT /api/v1/admin/system/ila3-beta-users.
func (h *AdminSystemHandler) SetILA3BetaUser(c *gin.Context) {
	var req dto.SetILA3BetaUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.flags.SetILA3BetaUser(c.Request.Context(), actorOf(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Akses beta ILA 3.0 pengguna diperbarui", res)
}

// ChangeMode menangani PUT /api/v1/admin/system/mode.
func (h *AdminSystemHandler) ChangeMode(c *gin.Context) {
	var req dto.MaintenanceRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	result, err := h.ops.ChangeMode(c.Request.Context(), actorOf(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Mode platform diperbarui", result)
}

// DiscordConfig menangani GET /api/v1/admin/system/discord.
func (h *AdminSystemHandler) DiscordConfig(c *gin.Context) {
	result, err := h.discord.GetConfig(c.Request.Context())
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Pengaturan siaran Discord", result)
}

// DiscordBroadcasts menangani GET /api/v1/admin/system/discord/broadcasts.
func (h *AdminSystemHandler) DiscordBroadcasts(c *gin.Context) {
	q := parseAdminPagination(c)
	items, meta, err := h.discord.BroadcastsPaged(c.Request.Context(), repository.DiscordBroadcastFilter{
		Symbol:     c.Query("symbol"),
		EvalStatus: c.Query("status"),
		Page:       q.Page,
		PerPage:    q.PerPage,
	})
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OKWithMeta(c, "Riwayat siaran Discord", items, meta)
}

// UpdateDiscordConfig menangani PUT /api/v1/admin/system/discord.
func (h *AdminSystemHandler) UpdateDiscordConfig(c *gin.Context) {
	var req dto.UpdateDiscordSignalConfigRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	result, err := h.discord.UpdateConfig(c.Request.Context(), actorOf(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Pengaturan Discord diperbarui", result)
}

// TestDiscordSignal menangani POST /api/v1/admin/system/discord/test-signal.
func (h *AdminSystemHandler) TestDiscordSignal(c *gin.Context) {
	if err := h.discord.SendTestSignal(c.Request.Context(), actorOf(c)); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Contoh sinyal terkirim ke Discord", nil)
}

// TestDiscordRecap menangani POST /api/v1/admin/system/discord/test-recap.
func (h *AdminSystemHandler) TestDiscordRecap(c *gin.Context) {
	if err := h.discord.SendTestRecap(c.Request.Context(), actorOf(c)); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Rekap harian terkirim ke Discord", nil)
}

// SyncDiscordRoles menangani POST /api/v1/admin/system/discord/sync-roles.
func (h *AdminSystemHandler) SyncDiscordRoles(c *gin.Context) {
	report, err := h.discord.SyncDiscordRoles(c.Request.Context(), actorOf(c))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Sinkronisasi role Discord selesai", report)
}

// SupportNotes menangani GET /api/v1/admin/users/:id/support-notes.
func (h *AdminSystemHandler) SupportNotes(c *gin.Context) {
	result, err := h.ops.SupportNotes(c.Request.Context(), c.Param("id"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Jurnal dukungan", result)
}

// AddSupportNote menangani POST /api/v1/admin/users/:id/support-notes.
func (h *AdminSystemHandler) AddSupportNote(c *gin.Context) {
	var req dto.SupportNoteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	result, err := h.ops.AddSupportNote(c.Request.Context(), actorOf(c), c.Param("id"), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Catatan dukungan disimpan", result)
}

// PublicStatusHandler menyajikan mode platform tanpa sesi.
type PublicStatusHandler struct {
	public           service.PublicStatusService
	turnstileSiteKey string
}

// NewPublicStatusHandler merangkai handler status publik.
func NewPublicStatusHandler(public service.PublicStatusService) *PublicStatusHandler {
	return &PublicStatusHandler{public: public}
}

// SetTurnstileSiteKey memasang kunci publik Turnstile untuk diteruskan ke frontend.
func (h *PublicStatusHandler) SetTurnstileSiteKey(siteKey string) {
	h.turnstileSiteKey = siteKey
}

// Status menangani GET /api/v1/status.
func (h *PublicStatusHandler) Status(c *gin.Context) {
	result, err := h.public.Status(c.Request.Context())
	if err != nil {
		c.Error(err)
		return
	}
	if result != nil && h.turnstileSiteKey != "" {
		result.TurnstileSiteKey = h.turnstileSiteKey
	}
	httpx.OK(c, "Status layanan", result)
}

// actorOf membentuk pelaku admin dari konteks permintaan.
func actorOf(c *gin.Context) service.AdminActor {
	return service.AdminActor{
		ID:        middleware.CurrentUserID(c),
		RequestID: c.GetString(middleware.ContextRequestID),
	}
}
