package repository

import (
	"context"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/model"
)

func openAssistantTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file::memory:?cache=shared"), &gorm.Config{
		Logger: logger.Discard,
	})
	if err != nil {
		t.Fatalf("membuka sqlite uji: %v", err)
	}
	if err := db.AutoMigrate(&model.AISession{}, &model.AIMessage{}, &model.AIUserMemory{}, &model.AIQuotaWindow{}); err != nil {
		t.Fatalf("migrasi tabel asisten: %v", err)
	}
	return db
}

func TestAssistantRepository_SingleSessionAndCompaction(t *testing.T) {
	ctx := context.Background()
	db := openAssistantTestDB(t)
	repo := NewAssistantRepository(db)

	s1, err := repo.GetOrCreateSession(ctx, "user-1")
	if err != nil {
		t.Fatalf("GetOrCreateSession: %v", err)
	}
	s2, err := repo.GetOrCreateSession(ctx, "user-1")
	if err != nil {
		t.Fatalf("GetOrCreateSession kedua: %v", err)
	}
	if s1.ID != s2.ID {
		t.Fatalf("diharapkan 1 sesi per user, dapat %s dan %s", s1.ID, s2.ID)
	}

	t0 := time.Date(2026, 11, 23, 10, 0, 0, 0, time.UTC)
	saved, err := repo.AppendMessages(ctx, s1.ID, "user-1", t0, []model.AIMessage{
		{Role: "user", Content: "Halo"},
		{Role: "assistant", Content: "", ToolCallsJSON: `[{"id":"call_1"}]`},
		{Role: "tool", Content: `{"ok":true}`, ToolCallID: "call_1", ToolName: "get_signals"},
		{Role: "assistant", Content: "Ada 1 sinyal XAUUSD."},
	})
	if err != nil {
		t.Fatalf("AppendMessages: %v", err)
	}
	if len(saved) != 4 || saved[0].Seq != 1 || saved[3].Seq != 4 {
		t.Fatalf("urutan seq salah: %+v", saved)
	}

	display, hasMore, err := repo.ListDisplayMessages(ctx, s1.ID, 0, 10)
	if err != nil {
		t.Fatalf("ListDisplayMessages: %v", err)
	}
	if hasMore || len(display) != 2 {
		t.Fatalf("pesan tampilan diharapkan 2 (tanpa tool/empty), dapat %d (hasMore=%v)", len(display), hasMore)
	}
	if display[0].Content != "Halo" || display[1].Content != "Ada 1 sinyal XAUUSD." {
		t.Fatalf("isi tampilan tak sesuai: %+v", display)
	}

	if err := repo.ApplyCompaction(ctx, s1.ID, "user-1", 3, "Ringkasan awal", "- Pantau XAUUSD", t0.Add(time.Minute)); err != nil {
		t.Fatalf("ApplyCompaction: %v", err)
	}

	active, err := repo.ListActiveMessages(ctx, s1.ID, 20)
	if err != nil {
		t.Fatalf("ListActiveMessages: %v", err)
	}
	if len(active) != 1 || active[0].Seq != 4 {
		t.Fatalf("pesan aktif setelah compact diharapkan seq 4 saja, dapat %+v", active)
	}

	mem, err := repo.GetUserMemory(ctx, "user-1")
	if err != nil {
		t.Fatalf("GetUserMemory: %v", err)
	}
	if mem.MemoryMarkdown != "- Pantau XAUUSD" {
		t.Fatalf("memori tak tersimpan: %q", mem.MemoryMarkdown)
	}
}

func TestAssistantRepository_RollingQuota24hLifecycleAndRefund(t *testing.T) {
	ctx := context.Background()
	db := openAssistantTestDB(t)
	repo := NewAssistantRepository(db)

	// Mulai 21:00 WIB (= 14:00 UTC).
	t0 := time.Date(2026, 12, 10, 14, 0, 0, 0, time.UTC)

	// Awalnya belum ada jendela aktif.
	st0, err := repo.GetRollingQuota(ctx, "u-roll", 2, t0)
	if err != nil || st0.Used != 0 || st0.Remaining != 2 || st0.Exhausted || st0.ResetsAt != nil {
		t.Fatalf("status awal salah: %+v err=%v", st0, err)
	}

	// Claim pertama -> timer 24 jam dimulai sampai t0+24h.
	st1, err := repo.ClaimRollingQuota(ctx, "u-roll", 2, t0)
	if err != nil || st1.Used != 1 || st1.Remaining != 1 || st1.Exhausted || st1.ResetsAt == nil || !st1.ResetsAt.Equal(t0.Add(24*time.Hour)) {
		t.Fatalf("claim ke-1 salah: %+v err=%v", st1, err)
	}

	// Refund pesan pertama -> baris dihapus sehingga timer tidak ikut terbakar.
	if err := repo.RefundRollingQuota(ctx, "u-roll", t0.Add(time.Minute)); err != nil {
		t.Fatalf("refund ke-1 gagal: %v", err)
	}
	stAfterFirstRefund, err := repo.GetRollingQuota(ctx, "u-roll", 2, t0.Add(2*time.Minute))
	if err != nil || stAfterFirstRefund.Used != 0 || stAfterFirstRefund.ResetsAt != nil {
		t.Fatalf("refund pesan pertama harus mereset timer, dapat: %+v err=%v", stAfterFirstRefund, err)
	}

	// Mulai lagi 1 jam kemudian (22:00 WIB) -> habiskan 2/2.
	tStart := t0.Add(time.Hour)
	if _, err := repo.ClaimRollingQuota(ctx, "u-roll", 2, tStart); err != nil {
		t.Fatalf("claim baru ke-1 gagal: %v", err)
	}
	stFull, err := repo.ClaimRollingQuota(ctx, "u-roll", 2, tStart.Add(10*time.Minute))
	if err != nil || !stFull.Exhausted || stFull.Remaining != 0 {
		t.Fatalf("claim ke-2 harus exhausted, dapat: %+v err=%v", stFull, err)
	}

	// Lewat tengah malam 00:05 WIB (+2 jam 5 menit) -> masih terkunci karena jendela 24 jam belum selesai.
	_, err = repo.ClaimRollingQuota(ctx, "u-roll", 2, tStart.Add(2*time.Hour+5*time.Minute))
	var qe *QuotaExceededError
	if err == nil || !asQuotaExceeded(err, &qe) || !qe.ResetsAt.Equal(tStart.Add(24*time.Hour)) {
		t.Fatalf("harus tetap ditolak sebelum 24 jam penuh, dapat err=%v qe=%+v", err, qe)
	}

	// Tepat 24 jam kemudian -> jendela baru mulai otomatis (used = 1).
	tNext := tStart.Add(24 * time.Hour)
	stReset, err := repo.ClaimRollingQuota(ctx, "u-roll", 2, tNext)
	if err != nil || stReset.Used != 1 || stReset.Exhausted || !stReset.ResetsAt.Equal(tNext.Add(24*time.Hour)) {
		t.Fatalf("setelah 24 jam jendela baru harus dimulai: %+v err=%v", stReset, err)
	}
}

func asQuotaExceeded(err error, target **QuotaExceededError) bool {
	if qe, ok := err.(*QuotaExceededError); ok {
		*target = qe
		return true
	}
	return false
}
