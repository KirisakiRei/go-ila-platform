package handler_test

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/connector"
	"ila/backend/internal/dto"
	"ila/backend/internal/handler"
	"ila/backend/internal/middleware"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/service"
)

func setupConnectorGateRouter(t *testing.T) (*gin.Engine, *gorm.DB, service.ConnectorService, func(userID string) string) {
	t.Helper()
	gin.SetMode(gin.TestMode)

	dsn := filepath.Join(t.TempDir(), "conn_gate.db")
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	sqlDB, err := db.DB()
	if err == nil {
		sqlDB.SetMaxOpenConns(1)
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	if err := db.AutoMigrate(
		&model.User{},
		&model.BrokerAccount{},
		&model.Credential{},
		&model.BrokerAccountState{},
		&model.Position{},
		&model.ExecutionRecord{},
		&model.AccountDailySummary{},
		&model.UserSignal{},
		&model.AuditLog{},
		&model.ConnectorSession{},
		&model.ConnectorCommand{},
		&model.ConnectorEventLog{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	downloadsDir := t.TempDir()
	for _, f := range []string{"RekaviaConnector.ex5", "RekaviaConnector.exe", "RekaviaConnector.apk"} {
		if err := os.WriteFile(filepath.Join(downloadsDir, f), []byte("binary-"+f), 0o600); err != nil {
			t.Fatalf("write artifact %s: %v", f, err)
		}
	}

	now := func() time.Time { return time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC) }
	svc := service.NewConnectorService(service.ConnectorServiceDeps{
		Repo:     repository.NewConnectorRepository(db),
		Users:    repository.NewUserRepository(db),
		Accounts: repository.NewBrokerAccountRepository(db),
		Hub:      connector.NewHub(),
		Clock:    now,
	})
	h := handler.NewConnectorHandler(svc, "secret", "https://rekavia.com", downloadsDir)

	// Stub session auth middleware yang membaca header X-Test-User-ID untuk pengujian unit.
	sessionAuth := func(c *gin.Context) {
		uid := strings.TrimSpace(c.GetHeader("X-Test-User-ID"))
		if uid == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"success": false, "error": "UNAUTHORIZED"})
			return
		}
		c.Set(middleware.ContextUserID, uid)
		c.Next()
	}

	r := gin.New()
	r.Use(middleware.ErrorHandler(slog.Default()))
	r.GET("/api/v1/connectors/downloads/:artifact", h.DownloadAuthMiddleware(sessionAuth), h.DownloadArtifact)

	connAPI := r.Group("/api/v1/connector")
	connAPI.Use(h.AuthMiddleware())
	{
		connAPI.GET("/ws", func(c *gin.Context) { c.Status(http.StatusOK) })
		connAPI.POST("/heartbeat", h.Heartbeat)
	}

	return r, db, svc, func(userID string) string { return userID }
}

func TestFase3_HTTPGateDownloadDanConnectorWS(t *testing.T) {
	r, db, svc, _ := setupConnectorGateRouter(t)
	verified := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)

	users := map[string]*model.User{}
	for _, tier := range model.AllTiers {
		u := &model.User{
			Email:           tier + "@example.com",
			Username:        "u_" + tier,
			PasswordHash:    "hash",
			Name:            tier,
			Tier:            tier,
			Role:            "user",
			Status:          model.UserStatusActive,
			EmailVerifiedAt: &verified,
		}
		if err := db.Create(u).Error; err != nil {
			t.Fatalf("create user %s: %v", tier, err)
		}
		users[tier] = u
	}

	// 1. Download tanpa autentikasi -> 401.
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/connectors/downloads/mt5-ea", nil)
	r.ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("tanpa auth download harus 401, dapat %d", w.Code)
	}

	// 2. Download untuk Free/Basic/Plus -> 403 FORBIDDEN pada semua artifact (.ex5/.exe/.apk).
	for _, tier := range []string{model.TierFree, model.TierBasic, model.TierPlus} {
		for _, art := range []string{"mt5-ea", "desktop-win", "android-apk"} {
			w := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/api/v1/connectors/downloads/"+art, nil)
			req.Header.Set("X-Test-User-ID", users[tier].ID)
			r.ServeHTTP(w, req)
			if w.Code != http.StatusForbidden {
				t.Fatalf("tier %s download %s harus 403, dapat %d (%s)", tier, art, w.Code, w.Body.String())
			}
			if !strings.Contains(w.Body.String(), "Ultimate") {
				t.Fatalf("pesan 403 harus menyebut upgrade Ultimate, dapat: %s", w.Body.String())
			}
		}
	}

	// 3. Download untuk Ultimate & Pioneer -> 200 OK.
	for _, tier := range []string{model.TierUltimate, model.TierPioneer} {
		for _, art := range []string{"mt5-ea", "desktop-win", "android-apk"} {
			w := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/api/v1/connectors/downloads/"+art, nil)
			req.Header.Set("X-Test-User-ID", users[tier].ID)
			r.ServeHTTP(w, req)
			if w.Code != http.StatusOK {
				t.Fatalf("tier %s download %s harus 200, dapat %d (%s)", tier, art, w.Code, w.Body.String())
			}
		}
	}

	// 4. Jalur WS & download via Connector Bearer token:
	// Buat token saat Ultimate -> lolos (200), lalu downgrade ke Plus -> 403 FORBIDDEN!
	created, err := svc.CreateMT5Account(context.Background(), users[model.TierUltimate].ID, dto.CreateMT5AccountRequest{
		Label: "MT5 Ultimate",
	})
	if err != nil {
		t.Fatalf("CreateMT5Account: %v", err)
	}

	wOK := httptest.NewRecorder()
	reqWS := httptest.NewRequest(http.MethodGet, "/api/v1/connector/ws", nil)
	reqWS.Header.Set("Authorization", "Bearer "+created.ConnectorToken)
	r.ServeHTTP(wOK, reqWS)
	if wOK.Code != http.StatusOK {
		t.Fatalf("WS Ultimate dengan token sah harus 200, dapat %d (%s)", wOK.Code, wOK.Body.String())
	}

	// Auto-updater dengan connector token milik Ultimate boleh mengunduh artifact.
	wDL := httptest.NewRecorder()
	reqDL := httptest.NewRequest(http.MethodGet, "/api/v1/connectors/downloads/desktop-win", nil)
	reqDL.Header.Set("Authorization", "Bearer "+created.ConnectorToken)
	r.ServeHTTP(wDL, reqDL)
	if wDL.Code != http.StatusOK {
		t.Fatalf("download via token Ultimate harus 200, dapat %d", wDL.Code)
	}

	// Downgrade user ke Plus -> WS & download via token konektor langsung 403 FORBIDDEN.
	if err := db.Model(&model.User{}).Where("id = ?", users[model.TierUltimate].ID).Update("tier", model.TierPlus).Error; err != nil {
		t.Fatalf("downgrade: %v", err)
	}
	wDownWS := httptest.NewRecorder()
	reqDownWS := httptest.NewRequest(http.MethodGet, "/api/v1/connector/ws", nil)
	reqDownWS.Header.Set("Authorization", "Bearer "+created.ConnectorToken)
	r.ServeHTTP(wDownWS, reqDownWS)
	if wDownWS.Code != http.StatusForbidden {
		t.Fatalf("WS setelah downgrade ke Plus harus 403, dapat %d (%s)", wDownWS.Code, wDownWS.Body.String())
	}

	wDownDL := httptest.NewRecorder()
	reqDownDL := httptest.NewRequest(http.MethodGet, "/api/v1/connectors/downloads/desktop-win", nil)
	reqDownDL.Header.Set("Authorization", "Bearer "+created.ConnectorToken)
	r.ServeHTTP(wDownDL, reqDownDL)
	if wDownDL.Code != http.StatusForbidden {
		t.Fatalf("download via token setelah downgrade ke Plus harus 403, dapat %d", wDownDL.Code)
	}
}

func TestConnectorDownloadVersionedFilename(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	_ = os.WriteFile(filepath.Join(dir, "RekaviaConnector.exe"), []byte("exe"), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "RekaviaConnector.apk"), []byte("apk"), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "RekaviaConnector.ex5"), []byte("ex5"), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(`{
		"desktop_win": {"version": "1.4.5"},
		"android_apk": {"version": "1.2.4"}
	}`), 0o644)

	h := handler.NewConnectorHandler(nil, "", "https://rekavia.com", dir)
	r := gin.New()
	r.GET("/downloads", h.ListDownloads)

	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/downloads", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}
	body := w.Body.String()
	for _, want := range []string{
		`"filename":"ILA-Platform-Desktop-v1.4.5.exe"`,
		`"version":"1.4.5"`,
		`"filename":"ILA-Platform-Android-v1.2.4.apk"`,
		`"version":"1.2.4"`,
		`"filename":"RekaviaConnector.ex5"`,
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("ListDownloads response missing %s:\n%s", want, body)
		}
	}
}
