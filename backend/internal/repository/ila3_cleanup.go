package repository

import (
	"context"
	"fmt"

	"gorm.io/gorm"

	"ila/backend/internal/model"
)

// CleanupLegacyILA3Timeframes menghapus baris saklar timeframe legacy 3-TF
// milik ILA 3.0 (4H/5M, D/15M, W/1H beserta alias penulisannya) dari tabel
// account_pair_timeframe. Aman dijalankan berulang (idempotent) dan tidak
// pernah menyentuh baris ILA 2.0 maupun pasangan 2-TF resmi New ILA 3.0.
func CleanupLegacyILA3Timeframes(ctx context.Context, db *gorm.DB) (int64, error) {
	tx := db.WithContext(ctx).
		Where("strategy = ?", "ila-3.0").
		Where(
			"(UPPER(htf) IN (?, ?) AND UPPER(ltf) IN (?, ?)) OR "+
				"(UPPER(htf) IN (?, ?, ?) AND UPPER(ltf) IN (?, ?)) OR "+
				"(UPPER(htf) IN (?, ?, ?) AND UPPER(ltf) IN (?, ?))",
			"4H", "H4", "5M", "M5",
			"D", "D1", "1D", "15M", "M15",
			"W", "W1", "1W", "1H", "H1",
		).
		Delete(&model.AccountPairTimeframe{})
	if tx.Error != nil {
		return 0, fmt.Errorf("bersihkan legacy timeframe ila-3.0: %w", tx.Error)
	}
	return tx.RowsAffected, nil
}
