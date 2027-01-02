package handler

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/authz"
	"ila/backend/internal/dto"
	"ila/backend/internal/middleware"
	"ila/backend/internal/service"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/httpx"
)

// AdminBackupHandler melayani endpoint backup & restore database superadmin (plans/41).
type AdminBackupHandler struct {
	svc service.AdminBackupService
}

// NewAdminBackupHandler merangkai handler backup database.
func NewAdminBackupHandler(svc service.AdminBackupService) *AdminBackupHandler {
	return &AdminBackupHandler{svc: svc}
}

// Register memasang seluruh route /system/backups dengan rate limiter khusus.
func (h *AdminBackupHandler) Register(g *gin.RouterGroup, guard AdminGuard) {
	createLimiter := middleware.RateLimitByUser(middleware.NewRateLimiter(3, 10*time.Minute))
	ticketLimiter := middleware.RateLimitByUser(middleware.NewRateLimiter(5, 10*time.Minute))
	exportLimiter := middleware.RateLimitByUser(middleware.NewRateLimiter(10, 10*time.Minute))
	previewLimiter := middleware.RateLimitByUser(middleware.NewRateLimiter(5, 10*time.Minute))
	restoreLimiter := middleware.RateLimitByUser(middleware.NewRateLimiter(2, 30*time.Minute))

	g.GET("/system/backups", guard(http.MethodGet, "/system/backups", authz.SystemBackup), h.List)
	g.POST("/system/backups", guard(http.MethodPost, "/system/backups", authz.SystemBackup), createLimiter, h.Create)
	g.POST("/system/backups/export-ticket", guard(http.MethodPost, "/system/backups/export-ticket", authz.SystemBackup), ticketLimiter, h.IssueExportTicket)
	g.GET("/system/backups/export/:ticket", guard(http.MethodGet, "/system/backups/export/:ticket", authz.SystemBackup), exportLimiter, h.DownloadExport)
	g.POST("/system/backups/restore/preview", guard(http.MethodPost, "/system/backups/restore/preview", authz.SystemBackup), previewLimiter, h.PreviewRestore)
	g.POST("/system/backups/restore/execute", guard(http.MethodPost, "/system/backups/restore/execute", authz.SystemBackup), restoreLimiter, h.ExecuteRestore)
}

// List menangani GET /api/v1/admin/system/backups.
func (h *AdminBackupHandler) List(c *gin.Context) {
	q := parseAdminPagination(c)
	result, meta, err := h.svc.List(c.Request.Context(), middleware.CurrentUserID(c), q)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OKWithMeta(c, "Daftar snapshot database", result, meta)
}

// Create menangani POST /api/v1/admin/system/backups.
func (h *AdminBackupHandler) Create(c *gin.Context) {
	var req dto.AdminBackupCreateRequest
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			c.Error(httpx.WrapValidation(err.Error()))
			return
		}
	}
	item, err := h.svc.CreateSnapshot(c.Request.Context(), actorOf(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.Created(c, "Snapshot database berhasil dibuat dan diverifikasi", item)
}

// IssueExportTicket menangani POST /api/v1/admin/system/backups/export-ticket.
func (h *AdminBackupHandler) IssueExportTicket(c *gin.Context) {
	var req dto.AdminBackupExportTicketRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.IssueExportTicket(
		c.Request.Context(),
		actorOf(c),
		middleware.CurrentSessionID(c),
		c.ClientIP(),
		req,
	)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Tiket unduh terenkripsi siap dipakai selama 60 detik", res)
}

// DownloadExport menangani GET /api/v1/admin/system/backups/export/:ticket.
func (h *AdminBackupHandler) DownloadExport(c *gin.Context) {
	ticketID := strings.TrimSpace(c.Param("ticket"))
	if ticketID == "" {
		c.Error(apperror.ErrBadRequest)
		return
	}

	started := false
	err := h.svc.StreamExport(
		c.Request.Context(),
		ticketID,
		middleware.CurrentUserID(c),
		middleware.CurrentSessionID(c),
		c.ClientIP(),
		func(downloadName string) {
			started = true
			if downloadName == "" {
				downloadName = "ila-backup.ila.enc"
			}
			c.Header("Content-Type", "application/octet-stream")
			c.Header("Cache-Control", "no-store")
			c.Header("X-Content-Type-Options", "nosniff")
			c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, downloadName))
			c.Status(http.StatusOK)
		},
		c.Writer,
	)
	if err != nil && !started {
		c.Error(err)
	}
}

// PreviewRestore menangani POST /api/v1/admin/system/backups/restore/preview.
// Mendukung JSON { filename } untuk snapshot server dan multipart (file + passphrase)
// untuk unggahan berkas .ila.enc.
func (h *AdminBackupHandler) PreviewRestore(c *gin.Context) {
	ct := strings.ToLower(c.GetHeader("Content-Type"))
	if strings.HasPrefix(ct, "multipart/form-data") {
		maxBytes := h.svc.MaxUploadBytes() + (2 * 1024 * 1024)
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBytes)

		fileHeader, err := c.FormFile("file")
		if err != nil {
			c.Error(httpx.WrapValidation("Pilih berkas arsip terenkripsi (.ila.enc) terlebih dahulu."))
			return
		}
		passphrase := c.PostForm("passphrase")
		f, err := fileHeader.Open()
		if err != nil {
			c.Error(err)
			return
		}
		defer f.Close()

		res, err := h.svc.PreviewFromUpload(c.Request.Context(), actorOf(c), fileHeader.Filename, f, passphrase)
		if err != nil {
			c.Error(err)
			return
		}
		httpx.OK(c, "Verifikasi arsip selesai", res)
		return
	}

	var req dto.AdminBackupRestorePreviewServerRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.PreviewFromServer(c.Request.Context(), actorOf(c), req.Filename)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Verifikasi arsip selesai", res)
}

// ExecuteRestore menangani POST /api/v1/admin/system/backups/restore/execute.
func (h *AdminBackupHandler) ExecuteRestore(c *gin.Context) {
	var req dto.AdminBackupRestoreExecuteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.ExecuteRestore(c.Request.Context(), actorOf(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Pemulihan database selesai", res)
}
