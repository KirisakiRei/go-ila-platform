package repository

import (
	"context"
	"fmt"

	"gorm.io/gorm"
)

// EnsureConnectorPerformanceIndexes memasang indeks parsial komposit untuk query
// terpanas pada antrean perintah konektor dan posisi terbuka di PostgreSQL.
// Pada SQLite (unit test) fungsi ini tidak melakukan apa-apa.
func EnsureConnectorPerformanceIndexes(ctx context.Context, db *gorm.DB) error {
	if db == nil || db.Dialector == nil || db.Dialector.Name() != "postgres" {
		return nil
	}

	statements := []string{
		`CREATE INDEX IF NOT EXISTS idx_connector_command_pending_account
		 ON connector_command (broker_account_id, expires_at, created_at)
		 WHERE status = 'PENDING' AND deleted_at IS NULL`,
		`CREATE INDEX IF NOT EXISTS idx_position_open_user
		 ON "position" (user_id, broker_account_id)
		 WHERE status = 'OPEN' AND deleted_at IS NULL`,
	}
	for _, stmt := range statements {
		if err := db.WithContext(ctx).Exec(stmt).Error; err != nil {
			return fmt.Errorf("membuat indeks performa konektor: %w", err)
		}
	}
	return nil
}
