package handler

import (
	"context"
	"crypto/subtle"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"

	"ila/backend/internal/connector"
	"ila/backend/internal/dto"
	"ila/backend/internal/middleware"
	"ila/backend/internal/model"
	"ila/backend/internal/service"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/httpx"
)

const connectorAccountCtxKey = "connector_account"

var connectorWSUpgrader = websocket.Upgrader{
	ReadBufferSize:  1024,
	WriteBufferSize: 4096,
	CheckOrigin:     func(_ *http.Request) bool { return true },
}

// ConnectorHandler melayani komunikasi konektor lokal (MT5 EA, Desktop Windows,
// Android APK) dan endpoint pengelolaannya dari dashboard user.
type ConnectorHandler struct {
	svc            service.ConnectorService
	internalSecret string
	publicBaseURL  string
	downloadsDir   string
	serversDatPath string
}

func NewConnectorHandler(svc service.ConnectorService, internalSecret, publicBaseURL, downloadsDir string) *ConnectorHandler {
	return &ConnectorHandler{
		svc:            svc,
		internalSecret: strings.TrimSpace(internalSecret),
		publicBaseURL:  strings.TrimRight(strings.TrimSpace(publicBaseURL), "/"),
		downloadsDir:   strings.TrimSpace(downloadsDir),
	}
}

func (h *ConnectorHandler) SetServersDatPath(path string) {
	h.serversDatPath = strings.TrimSpace(path)
}

// AuthMiddleware memverifikasi Bearer token konektor (SHA-256) sebelum handler berjalan.
func (h *ConnectorHandler) AuthMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		rawToken := extractBearerToken(c)
		if rawToken == "" {
			httpx.Error(c, http.StatusUnauthorized, "UNAUTHORIZED", "Token konektor wajib disertakan", nil)
			c.Abort()
			return
		}
		account, err := h.svc.Authenticate(c.Request.Context(), rawToken)
		if err != nil {
			if errors.Is(err, apperror.ErrForbidden) {
				msg := strings.TrimPrefix(err.Error(), apperror.ErrForbidden.Error()+": ")
				httpx.Error(c, http.StatusForbidden, "FORBIDDEN", msg, nil)
			} else {
				httpx.Error(c, http.StatusUnauthorized, "UNAUTHORIZED", "Token konektor tidak sah atau sudah dicabut", nil)
			}
			c.Abort()
			return
		}
		c.Set(connectorAccountCtxKey, account)
		c.Next()
	}
}

// DownloadAuthMiddleware mewajibkan autentikasi pada unduhan binary konektor,
// baik lewat cookie sesi user (dashboard browser) maupun Bearer token konektor
// (auto-updater Desktop/Android). Keduanya tetap tunduk pada gate FeatureLocalConnector.
func (h *ConnectorHandler) DownloadAuthMiddleware(sessionAuth gin.HandlerFunc) gin.HandlerFunc {
	connAuth := h.AuthMiddleware()
	return func(c *gin.Context) {
		if extractBearerToken(c) != "" {
			connAuth(c)
			return
		}
		sessionAuth(c)
	}
}

func connectorAccountFrom(c *gin.Context) *model.BrokerAccount {
	v, _ := c.Get(connectorAccountCtxKey)
	acc, _ := v.(*model.BrokerAccount)
	return acc
}

func extractBearerToken(c *gin.Context) string {
	auth := strings.TrimSpace(c.GetHeader("Authorization"))
	if len(auth) > 7 && strings.EqualFold(auth[:7], "Bearer ") {
		return strings.TrimSpace(auth[7:])
	}
	// Cadangan untuk WebSocket client yang tidak bisa mengatur header Authorization.
	return strings.TrimSpace(c.Query("token"))
}

// Heartbeat menangani POST /api/v1/connector/heartbeat.
func (h *ConnectorHandler) Heartbeat(c *gin.Context) {
	account := connectorAccountFrom(c)
	var req dto.ConnectorHeartbeatRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.Heartbeat(
		c.Request.Context(),
		account,
		c.GetHeader("X-Device-Id"),
		c.GetHeader("X-Client-Type"),
		c.GetHeader("X-Client-Version"),
		c.GetHeader("X-Device-Name"),
		req,
	)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Heartbeat diterima", res)
}

// Poll menangani GET /api/v1/connector/poll?wait=25 (HTTPS Long-Polling MT5 EA).
func (h *ConnectorHandler) Poll(c *gin.Context) {
	account := connectorAccountFrom(c)
	waitSec := 20
	if raw := strings.TrimSpace(c.Query("wait")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil {
			waitSec = parsed
		}
	}
	cmds, err := h.svc.PollCommands(c.Request.Context(), account, waitSec)
	if err != nil {
		if c.Request.Context().Err() != nil {
			return
		}
		c.Error(err)
		return
	}
	if len(cmds) == 0 {
		c.Status(http.StatusNoContent)
		return
	}
	httpx.OK(c, "Perintah konektor tersedia", cmds)
}

// WS menangani GET /api/v1/connector/ws (WebSocket real-time Desktop & Android).
func (h *ConnectorHandler) WS(c *gin.Context) {
	account := connectorAccountFrom(c)
	conn, err := connectorWSUpgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	const (
		writeWait  = 10 * time.Second
		pongWait   = 45 * time.Second
		pingPeriod = 20 * time.Second
	)
	_ = conn.SetReadDeadline(time.Now().Add(pongWait))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(pongWait))
	})

	ctx, cancel := context.WithCancel(c.Request.Context())
	defer cancel()

	// Reader goroutine: tangkap close/pong dan hentikan koneksi saat klien putus.
	go func() {
		defer cancel()
		for {
			if _, _, readErr := conn.ReadMessage(); readErr != nil {
				return
			}
		}
	}()

	pushPending := func() bool {
		cmds, listErr := h.svc.PendingCommands(ctx, account.ID)
		if listErr != nil || len(cmds) == 0 {
			return true
		}
		_ = conn.SetWriteDeadline(time.Now().Add(writeWait))
		return conn.WriteJSON(gin.H{
			"type": "commands",
			"data": cmds,
		}) == nil
	}

	if !pushPending() {
		return
	}

	ch, unsub := h.svc.Subscribe(account.ID)
	defer unsub()

	alertCh, unsubAlerts := h.svc.SubscribeAlerts(account.UserID)
	defer unsubAlerts()

	pingTicker := time.NewTicker(pingPeriod)
	defer pingTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ch:
			if !pushPending() {
				return
			}
		case ev := <-alertCh:
			_ = conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := conn.WriteJSON(gin.H{
				"type": "alert",
				"data": ev,
			}); err != nil {
				return
			}
		case <-pingTicker.C:
			_ = conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}

// AckCommand menangani POST /api/v1/connector/commands/:id/ack.
func (h *ConnectorHandler) AckCommand(c *gin.Context) {
	account := connectorAccountFrom(c)
	res, err := h.svc.AckCommand(c.Request.Context(), account, c.Param("id"), c.GetHeader("X-Device-Id"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Perintah diklaim", res)
}

// ReportCommand menangani POST /api/v1/connector/commands/:id/report.
func (h *ConnectorHandler) ReportCommand(c *gin.Context) {
	account := connectorAccountFrom(c)
	var req dto.ConnectorCommandReportRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	if err := h.svc.ReportCommand(c.Request.Context(), account, c.Param("id"), req); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Laporan eksekusi tersimpan", gin.H{"status": req.Status})
}

// IngestEvent menangani POST /api/v1/connector/events.
func (h *ConnectorHandler) IngestEvent(c *gin.Context) {
	account := connectorAccountFrom(c)
	var req dto.ConnectorEventRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	processed, err := h.svc.IngestEvent(c.Request.Context(), account, req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Event posisi tersinkron", gin.H{"processed": processed})
}

// SyncPositions menangani POST /api/v1/connector/positions/sync.
func (h *ConnectorHandler) SyncPositions(c *gin.Context) {
	account := connectorAccountFrom(c)
	var req dto.ConnectorPositionsSyncRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	synced, err := h.svc.SyncPositions(c.Request.Context(), account, req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Rekonsiliasi posisi selesai", gin.H{"closed_synced": synced})
}

// UpdateFCMToken menangani POST /api/v1/connector/fcm-token.
func (h *ConnectorHandler) UpdateFCMToken(c *gin.Context) {
	account := connectorAccountFrom(c)
	var req dto.ConnectorFCMTokenRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	if err := h.svc.UpdateFCMToken(c.Request.Context(), account, req.FCMToken); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Token FCM tersimpan", nil)
}

// --- Endpoint Dashboard User ---

// CreateMT5 menangani POST /api/v1/accounts/mt5.
func (h *ConnectorHandler) CreateMT5(c *gin.Context) {
	var req dto.CreateMT5AccountRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.CreateMT5Account(c.Request.Context(), middleware.CurrentUserID(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	msg := "Akun MetaTrader 5 siap dihubungkan"
	if req.BrokerType == model.BrokerTypeMT4 {
		msg = "Akun MetaTrader 4 siap dihubungkan"
	}
	httpx.Created(c, msg, res)
}

// RotateToken menangani POST /api/v1/accounts/:id/connector/token.
func (h *ConnectorHandler) RotateToken(c *gin.Context) {
	res, err := h.svc.RotateConnectorToken(c.Request.Context(), middleware.CurrentUserID(c), c.Param("id"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Token konektor diperbarui", res)
}

// Bootstrap menangani POST /api/v1/accounts/:id/connector/bootstrap.
func (h *ConnectorHandler) Bootstrap(c *gin.Context) {
	res, err := h.svc.BootstrapAccount(c.Request.Context(), middleware.CurrentUserID(c), c.Param("id"))
	if err != nil {
		c.Error(err)
		return
	}
	c.Header("Cache-Control", "no-store")
	httpx.OK(c, "Konfigurasi konektor lokal siap dipasang", res)
}

// DisconnectSession menangani DELETE /api/v1/accounts/:id/connector/session.
func (h *ConnectorHandler) DisconnectSession(c *gin.Context) {
	if err := h.svc.DisconnectSession(c.Request.Context(), middleware.CurrentUserID(c), c.Param("id")); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Sesi konektor dilepas", nil)
}

// UpdateExecutionMode menangani PATCH /api/v1/accounts/:id/execution-mode.
func (h *ConnectorHandler) UpdateExecutionMode(c *gin.Context) {
	var req dto.UpdateExecutionModeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.UpdateExecutionMode(c.Request.Context(), middleware.CurrentUserID(c), c.Param("id"), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Mode eksekusi diperbarui", res)
}

// GetHealth menangani GET /api/v1/accounts/:id/connector/health.
func (h *ConnectorHandler) GetHealth(c *gin.Context) {
	res, err := h.svc.GetHealth(c.Request.Context(), middleware.CurrentUserID(c), c.Param("id"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Status konektor", res)
}

// DownloadMT5Set menangani GET /api/v1/accounts/:id/connector/mt5-set.
func (h *ConnectorHandler) DownloadMT5Set(c *gin.Context) {
	serverURL := h.publicBaseURL
	if serverURL == "" {
		serverURL = "https://api.ilatrading.com"
	}
	filename, content, err := h.svc.BuildMT5SetContent(
		c.Request.Context(),
		middleware.CurrentUserID(c),
		c.Param("id"),
		c.Query("token"),
		serverURL,
	)
	if err != nil {
		c.Error(err)
		return
	}
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	// MT5 resmi membaca preset .set dalam UTF-16LE BOM, sedangkan MT4 memakai ANSI/UTF-8 8-bit.
	if strings.HasPrefix(content, "; ILA Platform MT4") {
		c.Data(http.StatusOK, "text/plain; charset=utf-8", []byte(content))
		return
	}
	c.Data(http.StatusOK, "application/octet-stream", encodeUTF16LEBOM(content))
}

func encodeUTF16LEBOM(s string) []byte {
	encoded := utf16.Encode([]rune(s))
	buf := make([]byte, 2+len(encoded)*2)
	buf[0] = 0xFF
	buf[1] = 0xFE
	for i, u := range encoded {
		binary.LittleEndian.PutUint16(buf[2+i*2:], u)
	}
	return buf
}

func (h *ConnectorHandler) resolveArtifactPath(artifact string) (string, string, bool) {
	dir := h.downloadsDir
	if dir == "" {
		dir = "/app/connectors"
	}
	if artifact == "servers-dat" {
		for _, p := range []string{h.serversDatPath, filepath.Join(dir, "servers.dat")} {
			if p == "" {
				continue
			}
			if info, err := os.Stat(p); err == nil && !info.IsDir() {
				return p, "servers.dat", true
			}
		}
		return "", "", false
	}
	candidates := map[string][]string{
		"mt5-ea":      {"ILAConnector.ex5", "RekaviaConnector.ex5", "ILAConnector.mq5", "RekaviaConnector.mq5"},
		"mt4-ea":      {"ILAConnector.ex4", "ILAConnector.mq4"},
		"desktop-win": {"ILAConnector.exe", "RekaviaConnector.exe"},
		"android-apk": {"ILAConnector.apk", "RekaviaConnector.apk", "Rekavia.apk"},
	}
	names, ok := candidates[artifact]
	if !ok {
		return "", "", false
	}
	for _, name := range names {
		p := filepath.Join(dir, name)
		if info, err := os.Stat(p); err == nil && !info.IsDir() {
			return p, name, true
		}
	}
	// Cadangan saat pengembangan lokal: cek direktori repo connectors/mt5.
	if artifact == "mt5-ea" {
		for _, fallback := range []string{
			"connectors/mt5/ILAConnector.ex5",
			"../connectors/mt5/ILAConnector.ex5",
			"connectors/mt5/ILAConnector.mq5",
			"../connectors/mt5/ILAConnector.mq5",
			"connectors/mt5/RekaviaConnector.ex5",
			"../connectors/mt5/RekaviaConnector.ex5",
			"connectors/mt5/RekaviaConnector.mq5",
			"../connectors/mt5/RekaviaConnector.mq5",
		} {
			if info, err := os.Stat(fallback); err == nil && !info.IsDir() {
				return fallback, filepath.Base(fallback), true
			}
		}
	}
	if artifact == "mt4-ea" {
		for _, fallback := range []string{
			"connectors/mt4/ILAConnector.ex4",
			"../connectors/mt4/ILAConnector.ex4",
			"connectors/mt4/ILAConnector.mq4",
			"../connectors/mt4/ILAConnector.mq4",
		} {
			if info, err := os.Stat(fallback); err == nil && !info.IsDir() {
				return fallback, filepath.Base(fallback), true
			}
		}
	}
	return "", "", false
}

func sanitizeVersionTag(raw string) string {
	raw = strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(raw, "v"), "V"))
	if raw == "" || len(raw) > 24 {
		return ""
	}
	var b strings.Builder
	for _, r := range raw {
		if (r >= '0' && r <= '9') || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || r == '.' || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func (h *ConnectorHandler) readManifestVersions() map[string]string {
	dir := h.downloadsDir
	if dir == "" {
		dir = "/app/connectors"
	}
	raw, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if err != nil {
		return nil
	}
	var parsed map[string]struct {
		Version string `json:"version"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil
	}
	out := make(map[string]string, len(parsed))
	for k, v := range parsed {
		if ver := sanitizeVersionTag(v.Version); ver != "" {
			out[k] = ver
		}
	}
	return out
}

func (h *ConnectorHandler) versionedDownloadName(artifact, fallback string, versions map[string]string) (string, string) {
	switch artifact {
	case "desktop-win":
		if ver := versions["desktop_win"]; ver != "" {
			return fmt.Sprintf("ILA-Platform-Desktop-v%s.exe", ver), ver
		}
	case "android-apk":
		if ver := versions["android_apk"]; ver != "" {
			return fmt.Sprintf("ILA-Platform-Android-v%s.apk", ver), ver
		}
	case "mt5-ea":
		// Nama file .ex5 wajib mengikuti nama berkas agar cocok dengan blok <expert> MT5.
		return fallback, versions["mt5_ea"]
	case "mt4-ea":
		// Nama file .ex4 wajib mengikuti nama berkas agar cocok dengan blok <expert> MT4.
		return fallback, versions["mt4_ea"]
	}
	return fallback, ""
}

// ListDownloads menangani GET /api/v1/connectors/downloads.
func (h *ConnectorHandler) ListDownloads(c *gin.Context) {
	versions := h.readManifestVersions()
	items := make([]gin.H, 0, 4)
	for _, id := range []string{"mt5-ea", "mt4-ea", "desktop-win", "android-apk"} {
		_, rawName, ok := h.resolveArtifactPath(id)
		filename, version := h.versionedDownloadName(id, rawName, versions)
		items = append(items, gin.H{
			"id":           id,
			"available":    ok,
			"filename":     filename,
			"version":      version,
			"download_url": "/api/v1/connectors/downloads/" + id,
		})
	}
	httpx.OK(c, "Daftar unduhan konektor", items)
}

// LatestManifest menangani GET /api/v1/connectors/latest untuk auto-updater Desktop & Android.
func (h *ConnectorHandler) LatestManifest(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	dir := h.downloadsDir
	if dir == "" {
		dir = "/app/connectors"
	}
	raw, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if err != nil {
		httpx.OK(c, "Manifest versi konektor", gin.H{})
		return
	}
	var manifest map[string]any
	if err := json.Unmarshal(raw, &manifest); err != nil {
		httpx.OK(c, "Manifest versi konektor", gin.H{})
		return
	}
	httpx.OK(c, "Manifest versi konektor", manifest)
}

// DownloadArtifact menangani GET /api/v1/connectors/downloads/:artifact.
// Wajib terautentikasi (sesi user atau token konektor) dan lolos gate FeatureLocalConnector.
func (h *ConnectorHandler) DownloadArtifact(c *gin.Context) {
	if connectorAccountFrom(c) == nil {
		userID := middleware.CurrentUserID(c)
		if userID == "" {
			c.Error(apperror.ErrUnauthorized)
			return
		}
		if err := h.svc.RequireLocalConnector(c.Request.Context(), userID); err != nil {
			c.Error(err)
			return
		}
	}
	path, rawName, ok := h.resolveArtifactPath(c.Param("artifact"))
	if !ok {
		c.Error(fmt.Errorf("%w: file konektor belum tersedia di server", apperror.ErrNotFound))
		return
	}
	filename, _ := h.versionedDownloadName(c.Param("artifact"), rawName, h.readManifestVersions())
	switch strings.ToLower(filepath.Ext(filename)) {
	case ".apk":
		c.Header("Content-Type", "application/vnd.android.package-archive")
	case ".exe":
		c.Header("Content-Type", "application/vnd.microsoft.portable-executable")
	default:
		c.Header("Content-Type", "application/octet-stream")
	}
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.File(path)
}

// InternalNotify menangani POST /internal/connector/notify (dari Runner ke backend-api).
func (h *ConnectorHandler) InternalNotify(c *gin.Context) {
	if h.internalSecret == "" {
		c.Error(apperror.ErrForbidden)
		return
	}
	given := strings.TrimSpace(c.GetHeader("X-Internal-Secret"))
	if subtle.ConstantTimeCompare([]byte(given), []byte(h.internalSecret)) != 1 {
		c.Error(apperror.ErrUnauthorized)
		return
	}
	var body struct {
		AccountID string `json:"account_id" binding:"required"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	h.svc.Notify(strings.TrimSpace(body.AccountID))
	c.Status(http.StatusNoContent)
}

// InternalAlert menangani POST /internal/connector/alert (dari Runner ke backend-api)
// untuk meneruskan notifikasi trading ke aplikasi Desktop & Android secara real-time.
func (h *ConnectorHandler) InternalAlert(c *gin.Context) {
	if h.internalSecret == "" {
		c.Error(apperror.ErrForbidden)
		return
	}
	given := strings.TrimSpace(c.GetHeader("X-Internal-Secret"))
	if subtle.ConstantTimeCompare([]byte(given), []byte(h.internalSecret)) != 1 {
		c.Error(apperror.ErrUnauthorized)
		return
	}
	var body struct {
		UserID string `json:"user_id" binding:"required"`
		Title  string `json:"title" binding:"required"`
		Body   string `json:"body"`
		Level  string `json:"level"`
		URL    string `json:"url"`
		Tag    string `json:"tag"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	h.svc.BroadcastAlert(strings.TrimSpace(body.UserID), connector.AlertEvent{
		Title: strings.TrimSpace(body.Title),
		Body:  strings.TrimSpace(body.Body),
		Level: strings.TrimSpace(body.Level),
		URL:   strings.TrimSpace(body.URL),
		Tag:   strings.TrimSpace(body.Tag),
	})
	c.Status(http.StatusNoContent)
}
