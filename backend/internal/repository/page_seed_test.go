package repository

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/legal"
	"ila/backend/internal/model"
	"ila/backend/internal/pagecontent"
)

func TestPublicContentSeedAndRefresh(t *testing.T) {
	dsn := filepath.ToSlash(filepath.Join(t.TempDir(), "public_seed.db"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatalf("buka sqlite uji: %v", err)
	}
	if sqlDB, err := db.DB(); err == nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	if err := db.AutoMigrate(&model.Page{}, &model.PageSection{}, &model.PageItem{}, &model.Faq{}, &model.LegalDocument{}); err != nil {
		t.Fatalf("migrasi tabel uji: %v", err)
	}

	ctx := context.Background()
	t0 := time.Date(2026, 11, 8, 12, 0, 0, 0, time.UTC)
	t1 := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)

	// 1. Seed halaman awal, lalu simulasi 1 halaman disunting admin ("tentang").
	if n, err := SeedPages(ctx, db, pagecontent.Seeds(), t0); err != nil || n != 5 {
		t.Fatalf("SeedPages = (%d, %v), ingin (5, nil)", n, err)
	}
	if err := db.Model(&model.Page{}).Where("slug = ?", "tentang").Updates(map[string]any{
		"title":      "Suntingan Admin",
		"updated_by": "admin-1",
	}).Error; err != nil {
		t.Fatalf("simulasi suntingan admin: %v", err)
	}

	// RefreshSystemPages hanya menyentuh 4 halaman berstatus updated_by='system'.
	if n, err := RefreshSystemPages(ctx, db, pagecontent.Seeds(), t1); err != nil || n != 4 {
		t.Fatalf("RefreshSystemPages = (%d, %v), ingin (4, nil)", n, err)
	}
	var tentang model.Page
	if err := db.Where("slug = ?", "tentang").First(&tentang).Error; err != nil {
		t.Fatalf("baca tentang: %v", err)
	}
	if tentang.Title != "Suntingan Admin" {
		t.Fatalf("halaman suntingan admin ikut tertimpa: %q", tentang.Title)
	}

	// 2. SeedFAQs mengisi tabel kosong sekali, dan tidak menggandakan pada run kedua.
	if n, err := SeedFAQs(ctx, db, pagecontent.DefaultFAQs(), t1); err != nil || n != len(pagecontent.DefaultFAQs()) {
		t.Fatalf("SeedFAQs pertama = (%d, %v), ingin (%d, nil)", n, err, len(pagecontent.DefaultFAQs()))
	}
	if n, err := SeedFAQs(ctx, db, pagecontent.DefaultFAQs(), t1); err != nil || n != 0 {
		t.Fatalf("SeedFAQs kedua = (%d, %v), ingin (0, nil)", n, err)
	}

	// 3. SeedInitialDrafts + RefreshSystemDrafts memperbarui isi v1 tanpa memicu require_reaccept.
	legalRepo := NewLegalRepository(db)
	if n, err := legalRepo.SeedInitialDrafts(ctx, legal.Drafts(), t0); err != nil || n != 5 {
		t.Fatalf("SeedInitialDrafts = (%d, %v), ingin (5, nil)", n, err)
	}
	if err := db.Model(&model.LegalDocument{}).Where("slug = ? AND version = 1", legal.SlugRefund).Update("body_md", "draft lama").Error; err != nil {
		t.Fatalf("simulasi draft lama: %v", err)
	}
	if n, err := legalRepo.RefreshSystemDrafts(ctx, legal.Drafts(), t1); err != nil || n != 5 {
		t.Fatalf("RefreshSystemDrafts = (%d, %v), ingin (5, nil)", n, err)
	}
	var refundDoc model.LegalDocument
	if err := db.Where("slug = ? AND version = 1", legal.SlugRefund).First(&refundDoc).Error; err != nil {
		t.Fatalf("baca refund v1: %v", err)
	}
	if refundDoc.RequireReaccept {
		t.Fatalf("RefreshSystemDrafts tidak boleh menyalakan require_reaccept")
	}
	if !refundDoc.EffectiveAt.Equal(t1) {
		t.Fatalf("effective_at refund v1 = %v, ingin %v", refundDoc.EffectiveAt, t1)
	}
	if !strings.Contains(refundDoc.BodyMD, "Imaginary Liquidity, Indonesia") || !strings.Contains(refundDoc.BodyMD, "kendala teknis") {
		t.Fatalf("isi refund v1 tidak terbarui sesuai draft terbaru")
	}
}
