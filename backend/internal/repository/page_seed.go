package repository

import (
	"context"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"

	"ila/backend/internal/model"
	"ila/backend/internal/pagecontent"
)

// SeedPages mengisi isi awal halaman publik yang belum ada sama sekali.
//
// Halaman yang sudah tersimpan tidak disentuh: setelah admin menyunting isi,
// migrasi ulang tidak boleh menimpanya dengan teks awal. Dengan begitu seed
// aman dijalankan setiap kali migrasi berjalan.
func SeedPages(ctx context.Context, db *gorm.DB, seeds []pagecontent.Seed, at time.Time) (int, error) {
	seeded := 0

	for _, seed := range seeds {
		err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var existing int64
			if err := tx.Model(&model.Page{}).Where("slug = ?", seed.Slug).Count(&existing).Error; err != nil {
				return fmt.Errorf("memeriksa halaman %s: %w", seed.Slug, err)
			}
			if existing > 0 {
				return nil
			}

			page := &model.Page{
				Slug:            seed.Slug,
				Eyebrow:         seed.Eyebrow,
				Title:           seed.Title,
				Lead:            seed.Lead,
				MetaTitle:       seed.MetaTitle,
				MetaDescription: seed.MetaDescription,
				IsPublished:     true,
				UpdatedBy:       "system",
				Base:            model.Base{CreatedAt: at, UpdatedAt: at},
			}
			if err := tx.Create(page).Error; err != nil {
				if errors.Is(err, gorm.ErrDuplicatedKey) {
					return nil
				}
				return fmt.Errorf("menyimpan halaman %s: %w", seed.Slug, err)
			}

			for index, sectionSeed := range seed.Sections {
				section := &model.PageSection{
					PageSlug:    seed.Slug,
					Key:         sectionSeed.Key,
					Kind:        sectionSeed.Kind,
					Eyebrow:     sectionSeed.Eyebrow,
					Title:       sectionSeed.Title,
					Lead:        sectionSeed.Lead,
					Body:        sectionSeed.Body,
					Layout:      sectionSeed.Layout,
					SortOrder:   index + 1,
					IsPublished: true,
				}
				if err := tx.Create(section).Error; err != nil {
					return fmt.Errorf("menyimpan bagian %s/%s: %w", seed.Slug, sectionSeed.Key, err)
				}

				for itemIndex, itemSeed := range sectionSeed.Items {
					item := &model.PageItem{
						SectionID: section.ID,
						Label:     itemSeed.Label,
						Value:     itemSeed.Value,
						Note:      itemSeed.Note,
						Icon:      itemSeed.Icon,
						Href:      itemSeed.Href,
						SortOrder: itemIndex + 1,
					}
					if err := tx.Create(item).Error; err != nil {
						return fmt.Errorf("menyimpan butir %s/%s: %w", seed.Slug, sectionSeed.Key, err)
					}
				}
			}

			seeded++
			return nil
		})
		if err != nil {
			return seeded, err
		}
	}

	return seeded, nil
}

// RefreshSystemPages memperbarui halaman publik yang masih berstatus seed bawaan
// (updated_by = 'system') agar selaras dengan copywriting terbaru tanpa menimpa
// halaman yang sudah pernah disunting admin.
func RefreshSystemPages(ctx context.Context, db *gorm.DB, seeds []pagecontent.Seed, at time.Time) (int, error) {
	updated := 0
	for _, seed := range seeds {
		err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var existing model.Page
			err := tx.Where("slug = ?", seed.Slug).First(&existing).Error
			if err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return nil
				}
				return fmt.Errorf("membaca halaman %s: %w", seed.Slug, err)
			}
			if existing.UpdatedBy != "system" {
				return nil
			}

			var sectionIDs []string
			if err := tx.Model(&model.PageSection{}).Where("page_slug = ?", seed.Slug).Pluck("id", &sectionIDs).Error; err != nil {
				return fmt.Errorf("membaca section %s: %w", seed.Slug, err)
			}
			if len(sectionIDs) > 0 {
				if err := tx.Unscoped().Where("section_id IN ?", sectionIDs).Delete(&model.PageItem{}).Error; err != nil {
					return fmt.Errorf("menghapus item lama %s: %w", seed.Slug, err)
				}
			}
			if err := tx.Unscoped().Where("page_slug = ?", seed.Slug).Delete(&model.PageSection{}).Error; err != nil {
				return fmt.Errorf("menghapus section lama %s: %w", seed.Slug, err)
			}

			if err := tx.Model(&existing).Updates(map[string]any{
				"eyebrow":          seed.Eyebrow,
				"title":            seed.Title,
				"lead":             seed.Lead,
				"meta_title":       seed.MetaTitle,
				"meta_description": seed.MetaDescription,
				"updated_at":       at,
			}).Error; err != nil {
				return fmt.Errorf("memperbarui halaman %s: %w", seed.Slug, err)
			}

			for index, sectionSeed := range seed.Sections {
				section := &model.PageSection{
					PageSlug:    seed.Slug,
					Key:         sectionSeed.Key,
					Kind:        sectionSeed.Kind,
					Eyebrow:     sectionSeed.Eyebrow,
					Title:       sectionSeed.Title,
					Lead:        sectionSeed.Lead,
					Body:        sectionSeed.Body,
					Layout:      sectionSeed.Layout,
					SortOrder:   index + 1,
					IsPublished: true,
				}
				if err := tx.Create(section).Error; err != nil {
					return fmt.Errorf("menyimpan bagian %s/%s: %w", seed.Slug, sectionSeed.Key, err)
				}
				for itemIndex, itemSeed := range sectionSeed.Items {
					item := &model.PageItem{
						SectionID: section.ID,
						Label:     itemSeed.Label,
						Value:     itemSeed.Value,
						Note:      itemSeed.Note,
						Icon:      itemSeed.Icon,
						Href:      itemSeed.Href,
						SortOrder: itemIndex + 1,
					}
					if err := tx.Create(item).Error; err != nil {
						return fmt.Errorf("menyimpan butir %s/%s: %w", seed.Slug, sectionSeed.Key, err)
					}
				}
			}

			updated++
			return nil
		})
		if err != nil {
			return updated, err
		}
	}
	return updated, nil
}

// SeedFAQs mengisi daftar FAQ awal apabila tabel faq masih kosong.
// Jika admin sudah menambah atau mengubah FAQ, fungsi ini tidak menyentuh apa pun.
func SeedFAQs(ctx context.Context, db *gorm.DB, seeds []pagecontent.FaqSeed, at time.Time) (int, error) {
	var existing int64
	if err := db.WithContext(ctx).Model(&model.Faq{}).Count(&existing).Error; err != nil {
		return 0, fmt.Errorf("memeriksa jumlah faq: %w", err)
	}
	if existing > 0 {
		return 0, nil
	}

	seeded := 0
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		for index, item := range seeds {
			row := &model.Faq{
				Base:      model.Base{CreatedAt: at, UpdatedAt: at},
				Category:  item.Category,
				Question:  item.Question,
				AnswerMD:  item.AnswerMD,
				SortOrder: index + 1,
				IsActive:  true,
			}
			if err := tx.Create(row).Error; err != nil {
				return fmt.Errorf("menyimpan faq %d: %w", index+1, err)
			}
			seeded++
		}
		return nil
	})
	return seeded, err
}
