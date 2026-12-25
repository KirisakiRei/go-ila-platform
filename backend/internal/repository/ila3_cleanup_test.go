package repository

import (
	"context"
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/model"
)

func TestCleanupLegacyILA3Timeframes_IdempotentAndIsolated(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:"+uuid.NewString()+"?mode=memory&cache=shared"), &gorm.Config{
		Logger: logger.Discard,
	})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&model.AccountPairTimeframe{}); err != nil {
		t.Fatalf("automigrate: %v", err)
	}

	seed := []model.AccountPairTimeframe{
		// Legacy 3-TF ILA 3.0: wajib terhapus
		{BrokerAccountID: "acc-1", UserID: "u1", Symbol: "XAUUSD", Strategy: "ila-3.0", Htf: "4H", Ltf: "5M", IsWatch: true},
		{BrokerAccountID: "acc-1", UserID: "u1", Symbol: "XAUUSD", Strategy: "ila-3.0", Htf: "D", Ltf: "15M", IsWatch: true},
		{BrokerAccountID: "acc-1", UserID: "u1", Symbol: "XAUUSD", Strategy: "ila-3.0", Htf: "W", Ltf: "1H", IsWatch: true},
		// New ILA 3.0 2-TF: wajib tetap aman
		{BrokerAccountID: "acc-1", UserID: "u1", Symbol: "XAUUSD", Strategy: "ila-3.0", Htf: "H4", Ltf: "M15", IsWatch: true},
		{BrokerAccountID: "acc-1", UserID: "u1", Symbol: "XAUUSD", Strategy: "ila-3.0", Htf: "H1", Ltf: "M5", IsWatch: true},
		// ILA 2.0: tidak boleh pernah disentuh
		{BrokerAccountID: "acc-1", UserID: "u1", Symbol: "XAUUSD", Strategy: "ila-2.0", Htf: "H4", Ltf: "M15", IsWatch: true},
	}
	for i := range seed {
		if err := db.Create(&seed[i]).Error; err != nil {
			t.Fatalf("seed %d: %v", i, err)
		}
	}

	ctx := context.Background()
	removed, err := CleanupLegacyILA3Timeframes(ctx, db)
	if err != nil {
		t.Fatalf("cleanup 1: %v", err)
	}
	if removed != 3 {
		t.Fatalf("removed = %d, want 3", removed)
	}

	// Idempotent: pemanggilan kedua harus menghapus 0 baris.
	removed2, err := CleanupLegacyILA3Timeframes(ctx, db)
	if err != nil {
		t.Fatalf("cleanup 2: %v", err)
	}
	if removed2 != 0 {
		t.Fatalf("removed2 = %d, want 0", removed2)
	}

	var remain []model.AccountPairTimeframe
	if err := db.Find(&remain).Error; err != nil {
		t.Fatalf("find remain: %v", err)
	}
	if len(remain) != 3 {
		t.Fatalf("remaining rows = %d, want 3 (2 new ila-3.0 + 1 ila-2.0)", len(remain))
	}
}
