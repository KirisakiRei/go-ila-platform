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
		&model.AIQuotaWindow{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return db
}

func TestFase5_AssistantTierGateKuotaHarianWIBDanRefund(t *testing.T) {
	db := setupFase5AssistantDB(t)
	ctx := context.Background()
	// Selasa 8 Des 2026 pukul 21:00 WIB (= 14:00 UTC).
	cur := time.Date(2026, 12, 8, 14, 0, 0, 0, time.UTC)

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

	// 2. Basic: kuota harian default = 15 pesan.
	sessBasic, err := svc.GetSession(ctx, uBasic.ID, 0, 20)
	if err != nil || !sessBasic.Allowed || sessBasic.DailyQuotaLimit != 15 || sessBasic.DailyQuotaRemaining != 15 {
		t.Fatalf("GetSession Basic awal salah: %+v err=%v", sessBasic, err)
	}

	// Kegagalan LLM pada pesan pertama wajib me-refund kuota & tidak memulai timer 24 jam.
	failLLM = true
	if err := svc.ChatStream(ctx, uBasic.ID, "tes error", noopEmit); err == nil {
		t.Fatal("diharapkan error saat LLM gagal")
	}
	sessAfterErr, _ := svc.GetSession(ctx, uBasic.ID, 0, 20)
	if sessAfterErr.DailyQuotaRemaining != 15 || sessAfterErr.QuotaExhausted || sessAfterErr.QuotaResetsAt != nil {
		t.Fatalf("kuota & timer seharusnya bersih saat pesan pertama gagal, dapat=%+v", sessAfterErr)
	}
	failLLM = false

	// Kirim 15 pesan sukses dimulai 21:00 WIB -> pesan ke-15 done event menandai quota_exhausted=true.
	var lastDone assistant.StreamEvent
	for i := 1; i <= 15; i++ {
		err := svc.ChatStream(ctx, uBasic.ID, "halo", func(ev assistant.StreamEvent) error {
			if ev.Type == "done" {
				lastDone = ev
			}
			return nil
		})
		if err != nil {
			t.Fatalf("chat Basic ke-%d gagal: %v", i, err)
		}
	}
	if !lastDone.QuotaExhausted || lastDone.QuotaResetsAt == nil {
		t.Fatalf("event done pesan ke-15 seharusnya menandai quota_exhausted dan resets_at, dapat %+v", lastDone)
	}
	sessFull, _ := svc.GetSession(ctx, uBasic.ID, 0, 20)
	if sessFull.DailyQuotaUsed != 15 || sessFull.DailyQuotaRemaining != 0 || !sessFull.QuotaExhausted || sessFull.QuotaResetsAt == nil {
		t.Fatalf("kuota Basic seharusnya 15/15 (exhausted), dapat %+v", sessFull)
	}
	err = svc.ChatStream(ctx, uBasic.ID, "pesan ke-16", noopEmit)
	var quotaErr *AssistantQuotaError
	if !errors.Is(err, apperror.ErrTooManyRequests) || !errors.As(err, &quotaErr) {
		t.Fatalf("chat ke-16 Basic harus ErrTooManyRequests / AssistantQuotaError, dapat %v", err)
	}

	// 3. Lewat tengah malam 00:05 WIB (+3 jam 5 menit) -> MASIH terkunci karena jendela 24 jam bergulir.
	cur = time.Date(2026, 12, 8, 17, 5, 0, 0, time.UTC)
	sessMidnight, _ := svc.GetSession(ctx, uBasic.ID, 0, 20)
	if !sessMidnight.QuotaExhausted || sessMidnight.DailyQuotaRemaining != 0 {
		t.Fatalf("pada 00:05 WIB jendela 24 jam dari 21:00 belum habis, dapat %+v", sessMidnight)
	}
	if err := svc.ChatStream(ctx, uBasic.ID, "tengah malam", noopEmit); !errors.Is(err, apperror.ErrTooManyRequests) {
		t.Fatalf("chat saat 00:05 WIB masih harus ditolak ErrTooManyRequests, dapat %v", err)
	}

	// 4. Tepat 24 jam kemudian (Rabu 9 Des 21:00 WIB = 14:00 UTC) -> kuota reset otomatis ke 15!
	cur = time.Date(2026, 12, 9, 14, 0, 0, 0, time.UTC)
	sessReset, _ := svc.GetSession(ctx, uBasic.ID, 0, 20)
	if sessReset.DailyQuotaRemaining != 15 || sessReset.DailyQuotaUsed != 0 || sessReset.QuotaExhausted {
		t.Fatalf("setelah 24 jam penuh kuota Basic harus reset ke 15, dapat %+v", sessReset)
	}
	if err := svc.ChatStream(ctx, uBasic.ID, "siklus baru", noopEmit); err != nil {
		t.Fatalf("chat Basic setelah reset 24 jam seharusnya lolos: %v", err)
	}
}
