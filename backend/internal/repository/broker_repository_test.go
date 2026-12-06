package repository

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

func TestBrokerAccountRepository_DeleteSoftDeletesAndCleansUp(t *testing.T) {
	ctx := context.Background()
	dsn := filepath.Join(t.TempDir(), "broker_delete.db")
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatalf("membuka sqlite test: %v", err)
	}
	t.Cleanup(func() {
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})
	if err := db.AutoMigrate(
		&model.BrokerAccount{},
		&model.Subscription{},
		&model.BrokerAccountState{},
		&model.AccountPairTimeframe{},
		&model.AccountPairStrategy{},
		&model.ConnectorSession{},
	); err != nil {
		t.Fatalf("automigrate: %v", err)
	}

	accRepo := NewBrokerAccountRepository(db)
	connRepo := NewConnectorRepository(db)

	acc := &model.BrokerAccount{
		UserID:             "user-1",
		BrokerType:         model.BrokerTypeMT5,
		Label:              "tes",
		IsActive:           true,
		ConnectorTokenHash: "hash-rahasia-123",
	}
	acc.ID = "acc-mt5-1"
	if err := accRepo.Create(ctx, acc); err != nil {
		t.Fatalf("create account: %v", err)
	}
	if err := connRepo.UpsertSession(ctx, &model.ConnectorSession{
		BrokerAccountID: acc.ID,
		UserID:          acc.UserID,
		DeviceID:        "dev-1",
		ClientType:      model.ConnectorTypeMT5EA,
		LastHeartbeatAt: time.Now(),
	}); err != nil {
		t.Fatalf("upsert session: %v", err)
	}

	if err := accRepo.Delete(ctx, acc.ID); err != nil {
		t.Fatalf("Delete gagal: %v", err)
	}

	list, err := accRepo.ListByUser(ctx, acc.UserID)
	if err != nil {
		t.Fatalf("ListByUser gagal: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("akun seharusnya tidak muncul di ListByUser, dapat %d", len(list))
	}

	if _, err := connRepo.FindAccountByTokenHash(ctx, "hash-rahasia-123"); !errors.Is(err, apperror.ErrUnauthorized) {
		t.Fatalf("token konektor lama seharusnya ditolak (ErrUnauthorized), dapat %v", err)
	}

	if _, err := connRepo.FindSessionByAccount(ctx, acc.ID); !errors.Is(err, apperror.ErrNotFound) {
		t.Fatalf("sesi konektor seharusnya terhapus, dapat %v", err)
	}

	// Baris tetap ada secara Unscoped (soft-delete) agar riwayat posisi aman.
	var raw model.BrokerAccount
	if err := db.Unscoped().Where("id = ?", acc.ID).First(&raw).Error; err != nil {
		t.Fatalf("row soft-delete seharusnya tetap ada: %v", err)
	}
	if !raw.DeletedAt.Valid || raw.IsActive || !raw.IsFrozen || raw.ConnectorTokenHash != "" {
		t.Fatalf("state soft-delete tidak sesuai: %+v", raw)
	}
}
