package service

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/assistant"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

func setupFase5AssistantDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := filepath.Join(t.TempDir(), "fase5_ai.db")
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
		&model.AISession{},
		&model.AIMessage{},
		&model.AIUserMemory{},
		&model.AIQuota{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return db
}

func TestFase5_AssistantTierGateKuotaHarianWIBDanRefund(t *testing.T) {
	db := setupFase5AssistantDB(t)
	ctx := context.Background()
	// Selasa 8 Des 2026 pukul 23:45 WIB (= 16:45 UTC).
	cur := time.Date(2026, 12, 8, 16, 45, 0, 0, time.UTC)

	uFree := seedFase3User(t, db, "ai-free@example.com", model.TierFree, cur)
	uBasic := seedFase3User(t, db, "ai-basic@example.com", model.TierBasic, cur)

	failLLM := false
	llm := &stubAssistantLLM{
		streamFn: func(_ int, _ assistant.ChatRequest, onDelta func(string) error) (*assistant.ChatResult, error) {
			if failLLM {
				return nil, errors.New("upstream LLM status 503")
			}
			_ = onDelta("OK")
			return &assistant.ChatResult{Content: "OK"}, nil
		},
	}

	svc := NewAssistantService(AssistantServiceDeps{
		Enabled: true,
		Model:   "test-model",
		Repo:    repository.NewAssistantRepository(db),
		LLM:     llm,
		Tools: assistant.ToolDeps{
			Users: repository.NewUserRepository(db),
		},
		Clock: func() time.Time { return cur },
	})
	noopEmit := func(assistant.StreamEvent) error { return nil }

	// 1. Free: GetSession terkunci & ChatStream ditolak ErrForbidden.
	sessFree, err := svc.GetSession(ctx, uFree.ID, 0, 20)
	if err != nil {
		t.Fatalf("GetSession Free: %v", err)
	}
	if sessFree.Allowed || sessFree.DailyQuotaLimit != 0 || sessFree.LockedReason == "" {
		t.Fatalf("GetSession Free seharusnya terkunci, dapat %+v", sessFree)
	}
	if err := svc.ChatStream(ctx, uFree.ID, "halo", noopEmit); !errors.Is(err, apperror.ErrForbidden) {
		t.Fatalf("ChatStream Free harus ErrForbidden, dapat %v", err)
	}

	// 2. Basic: kuota harian default = 20 pesan.
	sessBasic, err := svc.GetSession(ctx, uBasic.ID, 0, 20)
	if err != nil || !sessBasic.Allowed || sessBasic.DailyQuotaLimit != 20 || sessBasic.DailyQuotaRemaining != 20 {
		t.Fatalf("GetSession Basic awal salah: %+v err=%v", sessBasic, err)
	}

	// Kegagalan LLM wajib me-refund kuota sehingga tidak hangus.
	failLLM = true
	if err := svc.ChatStream(ctx, uBasic.ID, "tes error", noopEmit); err == nil {
		t.Fatal("diharapkan error saat LLM gagal")
	}
	sessAfterErr, _ := svc.GetSession(ctx, uBasic.ID, 0, 20)
	if sessAfterErr.DailyQuotaRemaining != 20 {
		t.Fatalf("kuota seharusnya di-refund saat LLM gagal, sisa=%d", sessAfterErr.DailyQuotaRemaining)
	}
	failLLM = false

	// Kirim 20 pesan sukses -> pesan ke-21 wajib ditolak ErrTooManyRequests.
	for i := 1; i <= 20; i++ {
		if err := svc.ChatStream(ctx, uBasic.ID, "halo", noopEmit); err != nil {
			t.Fatalf("chat Basic ke-%d gagal: %v", i, err)
		}
	}
	sessFull, _ := svc.GetSession(ctx, uBasic.ID, 0, 20)
	if sessFull.DailyQuotaUsed != 20 || sessFull.DailyQuotaRemaining != 0 {
		t.Fatalf("kuota Basic seharusnya 20/20 (sisa 0), dapat %+v", sessFull)
	}
	if err := svc.ChatStream(ctx, uBasic.ID, "pesan ke-21", noopEmit); !errors.Is(err, apperror.ErrTooManyRequests) {
		t.Fatalf("chat ke-21 Basic harus ErrTooManyRequests, dapat %v", err)
	}

	// 3. Lewati 00:00 WIB (8 Des 17:05 UTC = 9 Des 00:05 WIB) -> kuota reset ke 20!
	cur = time.Date(2026, 12, 8, 17, 5, 0, 0, time.UTC)
	sessReset, _ := svc.GetSession(ctx, uBasic.ID, 0, 20)
	if sessReset.DailyQuotaRemaining != 20 || sessReset.DailyQuotaUsed != 0 {
		t.Fatalf("setelah 00:00 WIB kuota Basic harus reset ke 20, dapat %+v", sessReset)
	}
	if err := svc.ChatStream(ctx, uBasic.ID, "hari baru", noopEmit); err != nil {
		t.Fatalf("chat Basic setelah reset 00:00 WIB seharusnya lolos: %v", err)
	}
}
