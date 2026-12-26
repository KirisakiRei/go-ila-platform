package repository

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/model"
)

func TestNewBatchLegalGate_MatchesSingleLegalGate(t *testing.T) {
	dsn := fmt.Sprintf("file:%s_%d?mode=memory&cache=shared", t.Name(), time.Now().UnixNano())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&model.LegalDocument{}, &model.LegalAcceptance{}); err != nil {
		t.Fatalf("automigrate: %v", err)
	}

	now := time.Now().UTC()
	docs := []model.LegalDocument{
		{ID: "d1", Slug: "terms", Version: 1, Title: "Terms v1", BodyMD: "v1", RequireReaccept: true, PublishedAt: &now, EffectiveAt: now},
		{ID: "d2", Slug: "terms", Version: 2, Title: "Terms v2", BodyMD: "v2", RequireReaccept: true, PublishedAt: &now, EffectiveAt: now},
		{ID: "d3", Slug: "risk", Version: 1, Title: "Risk v1", BodyMD: "v1", RequireReaccept: true, PublishedAt: &now, EffectiveAt: now},
	}
	for i := range docs {
		if err := db.Create(&docs[i]).Error; err != nil {
			t.Fatalf("seed doc: %v", err)
		}
	}

	// u-ok: sudah setujui terms v2 + risk v1 -> tidak pending.
	// u-old: baru setujui terms v1 + risk v1 -> pending.
	// u-none: belum setujui apa pun -> pending.
	accepts := []model.LegalAcceptance{
		{ID: "a1", UserID: "u-ok", DocumentSlug: "terms", Version: 2, AcceptedAt: now},
		{ID: "a2", UserID: "u-ok", DocumentSlug: "risk", Version: 1, AcceptedAt: now},
		{ID: "a3", UserID: "u-old", DocumentSlug: "terms", Version: 1, AcceptedAt: now},
		{ID: "a4", UserID: "u-old", DocumentSlug: "risk", Version: 1, AcceptedAt: now},
	}
	for i := range accepts {
		if err := db.Create(&accepts[i]).Error; err != nil {
			t.Fatalf("seed acceptance: %v", err)
		}
	}

	ctx := context.Background()
	batchGate := NewBatchLegalGate(db)
	got := batchGate(ctx, []string{"u-ok", "u-old", "u-none"})

	if got["u-ok"] {
		t.Fatalf("u-ok seharusnya tidak pending, dapat true")
	}
	if !got["u-old"] {
		t.Fatalf("u-old seharusnya pending (versi lama), dapat false")
	}
	if !got["u-none"] {
		t.Fatalf("u-none seharusnya pending (belum pernah setuju), dapat false")
	}
}
