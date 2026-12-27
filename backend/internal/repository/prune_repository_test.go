package repository

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/model"
)

func TestPruneHistoricalDeletesExpiredJunkAndPreservesJournalAndPositions(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "prune.db")), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(
		&model.ApprovalToken{},
		&model.SignalEvent{},
		&model.NotificationLog{},
		&model.UserSignal{},
		&model.SignalCandleSnapshot{},
		&model.Position{},
	); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})

	now := time.Date(2026, 12, 27, 3, 0, 0, 0, time.UTC)
	old90 := now.Add(-90 * 24 * time.Hour)
	old10 := now.Add(-10 * 24 * time.Hour)
	recent := now.Add(-2 * 24 * time.Hour)

	// 1. approval_token: 3 expired >7d (uji multi-batch dengan BatchSize=2) + 1 fresh.
	for i := 0; i < 3; i++ {
		if err := db.Create(&model.ApprovalToken{
			ID: uuid.NewString(), TokenHash: uuid.NewString(), UserID: "u1", SignalID: "s1",
			Action: "approve", ExpiresAt: old10, CreatedAt: old10,
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Create(&model.ApprovalToken{
		ID: "tok-keep", TokenHash: uuid.NewString(), UserID: "u1", SignalID: "s1",
		Action: "approve", ExpiresAt: recent, CreatedAt: recent,
	}).Error; err != nil {
		t.Fatal(err)
	}

	// 2. signal_event: 2 tua + 1 baru.
	for i := 0; i < 2; i++ {
		if err := db.Create(&model.SignalEvent{
			ID: uuid.NewString(), UserID: "u1", SignalID: "s-old", ToStatus: "WAIT_HTF_SWEEP", CreatedAt: old90,
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Create(&model.SignalEvent{
		ID: "evt-keep", UserID: "u1", SignalID: "s-new", ToStatus: "READY_TO_ENTRY", CreatedAt: recent,
	}).Error; err != nil {
		t.Fatal(err)
	}

	// 3. notification_log: 1 tua + 1 baru.
	if err := db.Create(&model.NotificationLog{
		ID: "notif-old", UserID: "u1", Channel: "telegram", MessageKey: "k-old", Status: "SENT", CreatedAt: old90,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.NotificationLog{
		ID: "notif-keep", UserID: "u1", Channel: "telegram", MessageKey: "k-keep", Status: "SENT", CreatedAt: recent,
	}).Error; err != nil {
		t.Fatal(err)
	}

	// Posisi nyata yang merujuk sig-pos-linked.
	if err := db.Create(&model.Position{
		Base:   model.Base{ID: "pos-1", CreatedAt: old90, UpdatedAt: old90},
		UserID: "u1", BrokerAccountID: "acc-1", SourceSignalID: "sig-pos-linked",
		Symbol: "XAUUSD", Direction: "BUY", Status: model.PositionStatusClosedTP,
	}).Error; err != nil {
		t.Fatal(err)
	}

	// 4. user_signal:
	// - us-junk-1, us-junk-2: tua, WAIT_*/EXPIRED, tanpa posisi & tanpa eval -> HARUS DIHAPUS.
	// - us-consumed: tua tapi CONSUMED -> WAJIB AMAN.
	// - us-pos-id: tua tapi position_id terisi -> WAJIB AMAN.
	// - us-pos-ref: tua, status EXPIRED, tapi ada baris di position -> WAJIB AMAN.
	// - us-eval: tua, status EXPIRED, tapi punya eval_status jurnal -> WAJIB AMAN.
	// - us-recent: baru -> WAJIB AMAN.
	userSignals := []model.UserSignal{
		{Base: model.Base{ID: "us-junk-1", CreatedAt: old90, UpdatedAt: old90}, UserID: "u1", SignalID: "status-old-1", Status: "WAIT_HTF_SWEEP"},
		{Base: model.Base{ID: "us-junk-2", CreatedAt: old90, UpdatedAt: old90}, UserID: "u1", SignalID: "sig-old-expired", Status: model.SignalStatusExpired},
		{Base: model.Base{ID: "us-consumed", CreatedAt: old90, UpdatedAt: old90}, UserID: "u1", SignalID: "sig-consumed", Status: model.SignalStatusConsumed},
		{Base: model.Base{ID: "us-pos-id", CreatedAt: old90, UpdatedAt: old90}, UserID: "u1", SignalID: "sig-pos-id", Status: model.SignalStatusExpired, PositionID: "pos-xyz"},
		{Base: model.Base{ID: "us-pos-ref", CreatedAt: old90, UpdatedAt: old90}, UserID: "u1", SignalID: "sig-pos-linked", Status: model.SignalStatusExpired},
		{Base: model.Base{ID: "us-eval", CreatedAt: old90, UpdatedAt: old90}, UserID: "u1", SignalID: "sig-eval", Status: model.SignalStatusExpired, EvalStatus: "HIT_TP"},
		{Base: model.Base{ID: "us-recent", CreatedAt: recent, UpdatedAt: recent}, UserID: "u1", SignalID: "status-new-1", Status: "WAIT_HTF_SWEEP"},
	}
	for i := range userSignals {
		if err := db.Create(&userSignals[i]).Error; err != nil {
			t.Fatal(err)
		}
		// Paksa updated_at (GORM auto-fills UpdatedAt on Create).
		if err := db.Model(&model.UserSignal{}).Where("id = ?", userSignals[i].ID).
			UpdateColumn("updated_at", userSignals[i].UpdatedAt).Error; err != nil {
			t.Fatal(err)
		}
	}

	// 5. signal_candle_snapshot:
	// - snap-orphan: tua, tidak dipakai posisi/user_signal penting -> HARUS DIHAPUS.
	// - snap-pos: tua tapi dipakai position -> WAJIB AMAN.
	// - snap-eval: tua tapi dipakai user_signal terevaluasi -> WAJIB AMAN.
	// - snap-recent: baru -> WAJIB AMAN.
	snaps := []model.SignalCandleSnapshot{
		{ID: uuid.NewString(), SetupCanonicalID: "c-orphan", SignalID: "sig-orphan", Symbol: "XAUUSD", HTF: "H4", LTF: "M15", OutcomeStatus: "EXPIRED", PayloadGzip: []byte("x"), CreatedAt: old90},
		{ID: uuid.NewString(), SetupCanonicalID: "c-pos", SignalID: "sig-pos-linked", Symbol: "XAUUSD", HTF: "H4", LTF: "M15", OutcomeStatus: "TP", PayloadGzip: []byte("x"), CreatedAt: old90},
		{ID: uuid.NewString(), SetupCanonicalID: "c-eval", SignalID: "sig-eval", Symbol: "XAUUSD", HTF: "H4", LTF: "M15", OutcomeStatus: "TP", PayloadGzip: []byte("x"), CreatedAt: old90},
		{ID: uuid.NewString(), SetupCanonicalID: "c-recent", SignalID: "sig-recent", Symbol: "XAUUSD", HTF: "H4", LTF: "M15", OutcomeStatus: "EXPIRED", PayloadGzip: []byte("x"), CreatedAt: recent},
	}
	for i := range snaps {
		if err := db.Create(&snaps[i]).Error; err != nil {
			t.Fatal(err)
		}
	}

	repo := NewPruneRepository(db)
	cfg := DefaultPruneConfig()
	cfg.BatchSize = 2
	cfg.BatchPause = 0

	report, err := repo.PruneHistorical(context.Background(), now, cfg)
	if err != nil {
		t.Fatalf("PruneHistorical: %v", err)
	}

	if report.ApprovalTokens != 3 {
		t.Errorf("ApprovalTokens = %d, ingin 3", report.ApprovalTokens)
	}
	if report.SignalEvents != 2 {
		t.Errorf("SignalEvents = %d, ingin 2", report.SignalEvents)
	}
	if report.Notifications != 1 {
		t.Errorf("Notifications = %d, ingin 1", report.Notifications)
	}
	if report.UserSignals != 2 {
		t.Errorf("UserSignals = %d, ingin 2", report.UserSignals)
	}
	if report.CandleSnapshots != 1 {
		t.Errorf("CandleSnapshots = %d, ingin 1", report.CandleSnapshots)
	}

	// Verifikasi baris yang wajib dipertahankan masih utuh di DB.
	var remainingUS []model.UserSignal
	if err := db.Unscoped().Find(&remainingUS).Error; err != nil {
		t.Fatal(err)
	}
	if len(remainingUS) != 5 {
		t.Fatalf("sisa user_signal = %d, ingin 5 (consumed, pos_id, pos_ref, eval, recent)", len(remainingUS))
	}

	var remainingSnaps []model.SignalCandleSnapshot
	if err := db.Find(&remainingSnaps).Error; err != nil {
		t.Fatal(err)
	}
	if len(remainingSnaps) != 3 {
		t.Fatalf("sisa signal_candle_snapshot = %d, ingin 3 (pos, eval, recent)", len(remainingSnaps))
	}
}
