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

func TestAdminUserRepository_AnonymizeClearsPIIAndDiscord(t *testing.T) {
	dsn := fmt.Sprintf("file:%s_%d?mode=memory&cache=shared", t.Name(), time.Now().UnixNano())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&model.User{}); err != nil {
		t.Fatalf("automigrate: %v", err)
	}

	now := time.Now().UTC()
	dcID := "331310226047500288"
	u := &model.User{
		Name:            "Farrel",
		Username:        "farreltrades",
		Phone:           "08123456789",
		Email:           "farreltrades@gmail.com",
		PasswordHash:    "secret-hash",
		Role:            "user",
		Tier:            model.TierPlus,
		Status:          model.UserStatusActive,
		DiscordUserID:   &dcID,
		DiscordUsername: "farrelarrafif",
		DiscordLinkedAt: &now,
	}
	if err := db.Create(u).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}

	repo := NewAdminUserRepository(db)
	if err := repo.Anonymize(context.Background(), u.ID); err != nil {
		t.Fatalf("Anonymize: %v", err)
	}

	var got model.User
	if err := db.Where("id = ?", u.ID).First(&got).Error; err != nil {
		t.Fatalf("reload user: %v", err)
	}
	if got.Status != model.UserStatusDeleted {
		t.Fatalf("status=%q, want deleted", got.Status)
	}
	if got.Email == "farreltrades@gmail.com" || got.Username == "farreltrades" || got.Phone != "" || got.PasswordHash != "" {
		t.Fatalf("PII not cleared: email=%q username=%q phone=%q", got.Email, got.Username, got.Phone)
	}
	if got.DiscordUserID != nil || got.DiscordUsername != "" || got.DiscordLinkedAt != nil {
		t.Fatalf("Discord PII not cleared: id=%v username=%q linked=%v", got.DiscordUserID, got.DiscordUsername, got.DiscordLinkedAt)
	}
}
