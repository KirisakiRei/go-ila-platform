package repository

import (
	"context"

	"gorm.io/gorm"
)

// NewLegalGate membuat pemeriksa persetujuan dokumen untuk Runner.
//
// Runner memakainya sebelum eksekusi: bila ada dokumen wajib yang belum
// disetujui pada versi terbitnya, entry baru ditolak. Posisi yang sudah
// berjalan tidak disentuh (plans/09).
func NewLegalGate(db *gorm.DB) func(ctx context.Context, userID string) bool {
	// Versi terbit terakhir per slug dihitung lebih dulu; persetujuan harus
	// pada versi itu, bukan versi lama.
	const query = `WITH latest AS (
			SELECT DISTINCT ON (slug) slug, version
			FROM legal_document
			WHERE published_at IS NOT NULL AND require_reaccept = true
			ORDER BY slug, version DESC
		)
		SELECT COUNT(*) FROM latest l
		WHERE NOT EXISTS (
			SELECT 1 FROM legal_acceptance a
			WHERE a.user_id = ? AND a.document_slug = l.slug AND a.version >= l.version
		)`

	return func(ctx context.Context, userID string) bool {
		var pending int64
		if err := db.WithContext(ctx).Raw(query, userID).Scan(&pending).Error; err != nil {
			// Gagal membaca bukan alasan memblokir semua pengguna. Jalur
			// trading tidak boleh mati hanya karena satu query gagal.
			return false
		}
		return pending > 0
	}
}

// NewBatchLegalGate memeriksa status persetujuan dokumen wajib untuk sekumpulan
// user sekaligus dalam 1-2 query batch. Mengembalikan map[userID]pending.
func NewBatchLegalGate(db *gorm.DB) func(ctx context.Context, userIDs []string) map[string]bool {
	type latestDoc struct {
		Slug    string
		Version int
	}
	type userAcc struct {
		UserID       string
		DocumentSlug string
		MaxVersion   int
	}

	return func(ctx context.Context, userIDs []string) map[string]bool {
		res := make(map[string]bool, len(userIDs))
		if len(userIDs) == 0 {
			return res
		}

		// Portable SQL (Postgres & SQLite): ambil versi terbit tertinggi per slug.
		var latest []latestDoc
		if err := db.WithContext(ctx).
			Table("legal_document").
			Select("slug, MAX(version) AS version").
			Where("published_at IS NOT NULL AND require_reaccept = ?", true).
			Group("slug").
			Scan(&latest).Error; err != nil || len(latest) == 0 {
			return res
		}

		slugs := make([]string, 0, len(latest))
		required := make(map[string]int, len(latest))
		for _, doc := range latest {
			slugs = append(slugs, doc.Slug)
			required[doc.Slug] = doc.Version
		}

		accepted := make(map[string]map[string]int, len(userIDs))
		const chunkSize = 500
		for start := 0; start < len(userIDs); start += chunkSize {
			end := start + chunkSize
			if end > len(userIDs) {
				end = len(userIDs)
			}
			var rows []userAcc
			if err := db.WithContext(ctx).
				Table("legal_acceptance").
				Select("user_id, document_slug, MAX(version) AS max_version").
				Where("user_id IN ? AND document_slug IN ?", userIDs[start:end], slugs).
				Group("user_id, document_slug").
				Scan(&rows).Error; err != nil {
				// Gagal membaca tidak boleh memblokir seluruh fan-out.
				return make(map[string]bool)
			}
			for _, row := range rows {
				if accepted[row.UserID] == nil {
					accepted[row.UserID] = make(map[string]int, len(latest))
				}
				accepted[row.UserID][row.DocumentSlug] = row.MaxVersion
			}
		}

		for _, uid := range userIDs {
			uMap := accepted[uid]
			pending := false
			for slug, minVer := range required {
				if uMap == nil || uMap[slug] < minVer {
					pending = true
					break
				}
			}
			res[uid] = pending
		}
		return res
	}
}
