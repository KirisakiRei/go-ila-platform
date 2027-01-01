package handler

import (
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/authz"
	"ila/backend/internal/dto"
	"ila/backend/internal/middleware"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/service"
	"ila/backend/pkg/httpx"
)

const ctxVPSNodeKey = "vps_node"

// VPSHandler menangani endpoint agen VPS MT5, pengguna Managed VPS, dan panel admin fleet.
type VPSHandler struct {
	svc          service.VPSService
	downloadsDir string
}

func NewVPSHandler(svc service.VPSService) *VPSHandler {
	return &VPSHandler{svc: svc}
}

// SetDownloadsDir menetapkan folder artefak konektor (ILAConnector.ex5) agar
// agen Managed VPS dapat melakukan auto-sync EA tanpa SSH manual.
func (h *VPSHandler) SetDownloadsDir(dir string) {
	h.downloadsDir = strings.TrimSpace(dir)
}

// AgentAuthMiddleware memverifikasi Bearer token node + allowed_ip.
func (h *VPSHandler) AgentAuthMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		auth := strings.TrimSpace(c.GetHeader("Authorization"))
		if !strings.HasPrefix(auth, "Bearer ") {
			httpx.Error(c, http.StatusUnauthorized, "UNAUTHORIZED", "Token agen VPS wajib disertakan.", nil)
			c.Abort()
			return
		}
		token := strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
		node, err := h.svc.AuthenticateNode(c.Request.Context(), token, c.ClientIP())
		if err != nil {
			_ = httpx.Fail(c, err)
			c.Abort()
			return
		}
		c.Set(ctxVPSNodeKey, node)
		c.Next()
	}
}

func vpsNodeFrom(c *gin.Context) *model.VPSNode {
	v, ok := c.Get(ctxVPSNodeKey)
	if !ok {
		return nil
	}
	n, _ := v.(*model.VPSNode)
	return n
}

// --- Agent Endpoints -------------------------------------------------------

func (h *VPSHandler) AgentHeartbeat(c *gin.Context) {
	node := vpsNodeFrom(c)
	if node == nil {
		httpx.Error(c, http.StatusUnauthorized, "UNAUTHORIZED", "Sesi agen tidak sah.", nil)
		return
	}
	var req dto.VPSAgentHeartbeatRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		_ = httpx.Fail(c, httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.AgentHeartbeat(c.Request.Context(), node, req)
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Heartbeat VPS diterima.", res)
}

func (h *VPSHandler) AgentPollJob(c *gin.Context) {
	node := vpsNodeFrom(c)
	if node == nil {
		httpx.Error(c, http.StatusUnauthorized, "UNAUTHORIZED", "Sesi agen tidak sah.", nil)
		return
	}
	waitSec, _ := strconv.Atoi(c.DefaultQuery("wait", "20"))
	job, err := h.svc.AgentPollJob(c.Request.Context(), node, waitSec)
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Poll job selesai.", job)
}

func (h *VPSHandler) AgentReportJob(c *gin.Context) {
	node := vpsNodeFrom(c)
	if node == nil {
		httpx.Error(c, http.StatusUnauthorized, "UNAUTHORIZED", "Sesi agen tidak sah.", nil)
		return
	}
	var req dto.VPSAgentJobReportRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		_ = httpx.Fail(c, httpx.WrapValidation(err.Error()))
		return
	}
	if err := h.svc.AgentReportJob(c.Request.Context(), node, c.Param("id"), req); err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Laporan job diterima.", nil)
}

func (h *VPSHandler) AgentDownloadServersDat(c *gin.Context) {
	if vpsNodeFrom(c) == nil {
		httpx.Error(c, http.StatusUnauthorized, "UNAUTHORIZED", "Sesi agen tidak sah.", nil)
		return
	}
	path := h.svc.ServersDatPath()
	if _, err := os.Stat(path); err != nil {
		httpx.Error(c, http.StatusNotFound, "NOT_FOUND", "Master servers.dat belum tersedia.", nil)
		return
	}
	c.File(path)
}

func (h *VPSHandler) AgentDownloadMT5EA(c *gin.Context) {
	if vpsNodeFrom(c) == nil {
		httpx.Error(c, http.StatusUnauthorized, "UNAUTHORIZED", "Sesi agen tidak sah.", nil)
		return
	}
	dir := h.downloadsDir
	if dir == "" {
		dir = "/app/connectors"
	}
	for _, name := range []string{"ILAConnector.ex5", "RekaviaConnector.ex5"} {
		candidate := filepath.Join(dir, name)
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			c.Header("Cache-Control", "no-store")
			c.File(candidate)
			return
		}
	}
	httpx.Error(c, http.StatusNotFound, "NOT_FOUND", "Berkas ILAConnector.ex5 belum tersedia di server.", nil)
}

// --- User Endpoints --------------------------------------------------------

func (h *VPSHandler) ListBrokerServers(c *gin.Context) {
	items, err := h.svc.ListBrokerServers(c.Request.Context(), c.Query("search"))
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Daftar server MT5 tersedia.", items)
}

func (h *VPSHandler) UserQuota(c *gin.Context) {
	userID := middleware.CurrentUserID(c)
	res, err := h.svc.GetUserQuota(c.Request.Context(), userID)
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Kuota Managed VPS.", res)
}

func (h *VPSHandler) ProvisionSlot(c *gin.Context) {
	userID := middleware.CurrentUserID(c)
	var req dto.ProvisionVPSSlotRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		_ = httpx.Fail(c, httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.ProvisionSlot(c.Request.Context(), userID, c.Param("id"), req)
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.Created(c, "Slot Managed VPS sedang disiapkan.", res)
}

func (h *VPSHandler) UpdateCredentials(c *gin.Context) {
	userID := middleware.CurrentUserID(c)
	var req dto.UpdateVPSCredentialsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		_ = httpx.Fail(c, httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.UpdateCredentials(c.Request.Context(), userID, c.Param("id"), req)
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Kredensial MT5 diperbarui; container sedang dinyalakan ulang.", res)
}

func (h *VPSHandler) RestartUserSlot(c *gin.Context) {
	userID := middleware.CurrentUserID(c)
	res, err := h.svc.RestartUserSlot(c.Request.Context(), userID, c.Param("id"))
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Perintah restart VPS dikirim.", res)
}

func (h *VPSHandler) DestroyUserSlot(c *gin.Context) {
	userID := middleware.CurrentUserID(c)
	if err := h.svc.DestroyUserSlot(c.Request.Context(), userID, c.Param("id")); err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Slot Managed VPS dihentikan dan dilepaskan.", nil)
}

// --- Admin Endpoints -------------------------------------------------------

func (h *VPSHandler) RegisterAdmin(g *gin.RouterGroup, guard func(method, path, perm string) gin.HandlerFunc) {
	g.GET("/vps/nodes", guard(http.MethodGet, "/vps/nodes", authz.SystemView), h.AdminListNodes)
	g.POST("/vps/nodes", guard(http.MethodPost, "/vps/nodes", authz.SystemMaintenance), h.AdminCreateNode)
	g.PATCH("/vps/nodes/:id", guard(http.MethodPatch, "/vps/nodes/:id", authz.SystemMaintenance), h.AdminUpdateNode)
	g.POST("/vps/nodes/:id/rotate-token", guard(http.MethodPost, "/vps/nodes/:id/rotate-token", authz.SystemMaintenance), h.AdminRotateNodeToken)
	g.POST("/vps/nodes/sync-servers", guard(http.MethodPost, "/vps/nodes/sync-servers", authz.SystemMaintenance), h.AdminSyncServers)

	g.GET("/vps/slots", guard(http.MethodGet, "/vps/slots", authz.SystemView), h.AdminListSlots)
	g.POST("/vps/slots/:id/restart", guard(http.MethodPost, "/vps/slots/:id/restart", authz.SystemMaintenance), h.AdminRestartSlot)
	g.DELETE("/vps/slots/:id", guard(http.MethodDelete, "/vps/slots/:id", authz.SystemMaintenance), h.AdminDestroySlot)

	g.GET("/vps/servers", guard(http.MethodGet, "/vps/servers", authz.SystemView), h.AdminListBrokerServers)
	g.POST("/vps/servers", guard(http.MethodPost, "/vps/servers", authz.SystemMaintenance), h.AdminUpsertBrokerServer)
	g.DELETE("/vps/servers/:id", guard(http.MethodDelete, "/vps/servers/:id", authz.SystemMaintenance), h.AdminDeleteBrokerServer)

	g.GET("/vps/beta-users", guard(http.MethodGet, "/vps/beta-users", authz.SystemView), h.AdminListBetaUsers)
	g.PUT("/vps/beta-users", guard(http.MethodPut, "/vps/beta-users", authz.SystemMaintenance), h.AdminSetBetaUserSlots)
}

func (h *VPSHandler) AdminListNodes(c *gin.Context) {
	nodes, err := h.svc.ListNodes(c.Request.Context())
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Daftar node VPS MT5.", nodes)
}

func (h *VPSHandler) AdminCreateNode(c *gin.Context) {
	var req dto.CreateVPSNodeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		_ = httpx.Fail(c, httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.CreateNode(c.Request.Context(), middleware.CurrentUserID(c), req)
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.Created(c, "Node VPS MT5 berhasil didaftarkan.", res)
}

func (h *VPSHandler) AdminUpdateNode(c *gin.Context) {
	var req dto.UpdateVPSNodeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		_ = httpx.Fail(c, httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.UpdateNode(c.Request.Context(), middleware.CurrentUserID(c), c.Param("id"), req)
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Node VPS MT5 diperbarui.", res)
}

func (h *VPSHandler) AdminRotateNodeToken(c *gin.Context) {
	tok, err := h.svc.RotateNodeToken(c.Request.Context(), middleware.CurrentUserID(c), c.Param("id"))
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Token node VPS berhasil dirotasi.", gin.H{"node_token": tok})
}

func (h *VPSHandler) AdminSyncServers(c *gin.Context) {
	sent, err := h.svc.AdminBroadcastSyncServers(c.Request.Context())
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Sinkronisasi servers.dat dikirim ke node aktif.", gin.H{"nodes_notified": sent})
}

func (h *VPSHandler) AdminListSlots(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	perPage, _ := strconv.Atoi(c.DefaultQuery("per_page", "20"))
	items, meta, err := h.svc.ListSlots(c.Request.Context(), repository.VPSSlotFilter{
		NodeID:    c.Query("node_id"),
		Status:    c.Query("status"),
		SlotClass: c.Query("slot_class"),
		Search:    c.Query("search"),
		Page:      page,
		PerPage:   perPage,
	})
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OKWithMeta(c, "Daftar slot VPS MT5.", items, meta)
}

func (h *VPSHandler) AdminRestartSlot(c *gin.Context) {
	if err := h.svc.AdminRestartSlot(c.Request.Context(), middleware.CurrentUserID(c), c.Param("id")); err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Perintah restart slot dikirim.", nil)
}

func (h *VPSHandler) AdminDestroySlot(c *gin.Context) {
	if err := h.svc.AdminDestroySlot(c.Request.Context(), middleware.CurrentUserID(c), c.Param("id")); err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Perintah hapus slot dikirim.", nil)
}

func (h *VPSHandler) AdminListBrokerServers(c *gin.Context) {
	items, err := h.svc.AdminListBrokerServers(c.Request.Context(), c.Query("search"))
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Katalog server MT5.", items)
}

func (h *VPSHandler) AdminUpsertBrokerServer(c *gin.Context) {
	var req dto.CreateVPSBrokerServerRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		_ = httpx.Fail(c, httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.AdminUpsertBrokerServer(c.Request.Context(), req)
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.Created(c, "Server MT5 disimpan.", res)
}

func (h *VPSHandler) AdminDeleteBrokerServer(c *gin.Context) {
	if err := h.svc.AdminDeleteBrokerServer(c.Request.Context(), c.Param("id")); err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Server MT5 dihapus.", nil)
}

func (h *VPSHandler) AdminListBetaUsers(c *gin.Context) {
	items, err := h.svc.AdminListBetaUsers(c.Request.Context())
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Daftar pengguna beta Managed VPS.", items)
}

func (h *VPSHandler) AdminSetBetaUserSlots(c *gin.Context) {
	var req dto.SetVPSBetaUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		_ = httpx.Fail(c, httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.AdminSetBetaUserSlots(c.Request.Context(), middleware.CurrentUserID(c), req)
	if err != nil {
		_ = httpx.Fail(c, err)
		return
	}
	httpx.OK(c, "Kuota beta Managed VPS pengguna diperbarui.", res)
}
