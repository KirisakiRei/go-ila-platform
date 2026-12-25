package handler

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/authz"
	"ila/backend/internal/dto"
	"ila/backend/internal/middleware"
	"ila/backend/internal/service"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/httpx"
)

// InviteHandler adalah pintu HTTP undangan: panel admin, generator pengguna khusus, dan pemeriksaan publik.
type InviteHandler struct {
	admin  service.AdminInviteService
	publik service.InviteService
	user   service.UserInviteService
}

// NewInviteHandler merangkai handler undangan.
func NewInviteHandler(admin service.AdminInviteService, publik service.InviteService) *InviteHandler {
	h := &InviteHandler{admin: admin, publik: publik}
	if u, ok := admin.(service.UserInviteService); ok {
		h.user = u
	} else if u, ok := publik.(service.UserInviteService); ok {
		h.user = u
	}
	return h
}

// RegisterUser memasang route generator undangan milik pengguna yang diberi flag khusus.
func (h *InviteHandler) RegisterUser(g *gin.RouterGroup, createLimiter gin.HandlerFunc) {
	g.GET("/me/invites", h.UserList)
	if createLimiter != nil {
		g.POST("/me/invites", createLimiter, h.UserCreate)
	} else {
		g.POST("/me/invites", h.UserCreate)
	}
	g.POST("/me/invites/:id/revoke", h.UserRevoke)
}

// Register memasang route admin. Setiap route menyatakan permission-nya di sini.
//
// Undangan dijaga user.edit karena membuat undangan berarti memberi akses masuk
// ke platform; wewenangnya setara membuat akun.
func (h *InviteHandler) Register(g *gin.RouterGroup, guard AdminGuard) {
	g.GET("/invites", guard(http.MethodGet, "/invites", authz.UserView), h.List)
	g.POST("/invites", guard(http.MethodPost, "/invites", authz.UserEdit), h.Create)
	g.POST("/invites/:id/revoke", guard(http.MethodPost, "/invites/:id/revoke", authz.UserEdit), h.Revoke)
}

// actor mengambil pelaku dari sesi admin.
func (h *InviteHandler) actor(c *gin.Context) service.AdminActor {
	return service.AdminActor{ID: middleware.CurrentUserID(c), RequestID: c.GetString(middleware.ContextRequestID)}
}

// List menangani GET /api/v1/admin/invites.
func (h *InviteHandler) List(c *gin.Context) {
	q := parseAdminPagination(c)
	if pagedSvc, ok := h.admin.(interface {
		ListPaged(ctx context.Context, status string, page dto.PaginationQuery) ([]dto.InviteItem, dto.PaginationMeta, error)
	}); ok {
		items, meta, err := pagedSvc.ListPaged(c.Request.Context(), c.Query("status"), q)
		if err != nil {
			c.Error(err)
			return
		}
		httpx.OKWithMeta(c, "Daftar undangan", items, meta)
		return
	}
	items, err := h.admin.List(c.Request.Context(), c.Query("status"))
	if err != nil {
		c.Error(err)
		return
	}
	paged, meta := paginateSlice(items, q)
	httpx.OKWithMeta(c, "Daftar undangan", paged, meta)
}

// Create menangani POST /api/v1/admin/invites.
//
// Balasan memuat kode mentah satu kali; setelah ini kode tidak bisa dibaca lagi.
func (h *InviteHandler) Create(c *gin.Context) {
	var req dto.CreateInviteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	created, err := h.admin.Create(c.Request.Context(), h.actor(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.Created(c, "Undangan dibuat. Salin tautannya sekarang, tidak bisa dilihat lagi.", created)
}

// RevokeRequest adalah payload pencabutan undangan.
type RevokeRequest struct {
	Reason string `json:"reason" binding:"required,min=3,max=255"`
}

// Revoke menangani POST /api/v1/admin/invites/:id/revoke.
func (h *InviteHandler) Revoke(c *gin.Context) {
	var req RevokeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	if err := h.admin.Revoke(c.Request.Context(), h.actor(c), c.Param("id"), req.Reason); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Undangan dicabut", nil)
}

// Periksa menangani GET /api/v1/invites/:code (publik).
//
// Tidak memakai kuota. Halaman daftar memanggil ini untuk memutuskan apakah
// formulir ditampilkan; keputusan sebenarnya tetap diambil saat submit.
func (h *InviteHandler) Periksa(c *gin.Context) {
	info, err := h.publik.Periksa(c.Request.Context(), c.Param("code"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Undangan berlaku", info)
}

func (h *InviteHandler) requireInviteGenerator(c *gin.Context) bool {
	if h.user == nil {
		c.Error(apperror.ErrNotFound)
		return false
	}
	account, ok := middleware.SessionAccount(c)
	if !ok || account == nil || !account.CanGenerateInvites {
		c.Error(apperror.ErrForbidden)
		return false
	}
	return true
}

// UserList menangani GET /api/v1/me/invites untuk pengguna ber-flag khusus.
func (h *InviteHandler) UserList(c *gin.Context) {
	if !h.requireInviteGenerator(c) {
		return
	}
	q := parseAdminPagination(c)
	items, meta, err := h.user.ListPagedByCreator(c.Request.Context(), middleware.CurrentUserID(c), c.Query("status"), q)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OKWithMeta(c, "Daftar undangan Anda", items, meta)
}

// UserCreate menangani POST /api/v1/me/invites untuk pengguna ber-flag khusus.
func (h *InviteHandler) UserCreate(c *gin.Context) {
	if !h.requireInviteGenerator(c) {
		return
	}
	var req dto.CreateInviteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	created, err := h.user.Create(c.Request.Context(), h.actor(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.Created(c, "Undangan dibuat. Salin tautannya sekarang, tidak bisa dilihat lagi.", created)
}

// UserRevoke menangani POST /api/v1/me/invites/:id/revoke hanya untuk undangan milik sendiri.
func (h *InviteHandler) UserRevoke(c *gin.Context) {
	if !h.requireInviteGenerator(c) {
		return
	}
	var req RevokeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	if err := h.user.RevokeOwned(c.Request.Context(), h.actor(c), c.Param("id"), req.Reason); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Undangan dicabut", nil)
}
