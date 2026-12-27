package service

import (
	"context"
	"errors"
	"strings"

	"ila/backend/internal/audit"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/settings"
	"ila/backend/pkg/apperror"
)

// AdminSystemService mengatur flag operasional dari panel admin.
//
// Tujuannya memberi rem darurat tanpa SSH: mematikan eksekusi, memaksa
// simulasi, atau menurunkan batas harian saat pasar berjalan aneh
// (plans/11 Fase I).
type AdminSystemService interface {
	Settings(ctx context.Context) ([]settings.Snapshot, error)
	UpdateSetting(ctx context.Context, actor AdminActor, key string, req dto.SystemSettingRequest) (*settings.Snapshot, error)
	ResetSetting(ctx context.Context, actor AdminActor, key string, req dto.SystemSettingRequest) error
	ListILA3BetaUsers(ctx context.Context) ([]dto.ILA3BetaUserDTO, error)
	SetILA3BetaUser(ctx context.Context, actor AdminActor, req dto.SetILA3BetaUserRequest) (*dto.ILA3BetaUserDTO, error)
}

// ILA3BetaUserStore adalah kebutuhan penyimpanan allowlist beta ILA 3.0.
type ILA3BetaUserStore interface {
	ListILA3BetaUsers(ctx context.Context) ([]model.User, error)
	SetILA3BetaByEmail(ctx context.Context, email string, allowed bool) (*model.User, error)
}

type adminSystemService struct {
	flags     *settings.Service
	store     SettingsStore
	audit     AdminAudit
	betaUsers ILA3BetaUserStore
}

// SettingsStore adalah kebutuhan penyimpanan override milik service.
type SettingsStore interface {
	Rows(ctx context.Context) ([]model.SystemSetting, error)
	Delete(ctx context.Context, key string) error
}

// NewAdminSystemService merangkai pengelola flag sistem.
func NewAdminSystemService(flags *settings.Service, store SettingsStore, recorder AdminAudit) AdminSystemService {
	return &adminSystemService{flags: flags, store: store, audit: recorder}
}

// WithILA3BetaStore memasang penyimpanan allowlist pengguna beta ILA 3.0.
func WithILA3BetaStore(target AdminSystemService, store ILA3BetaUserStore) AdminSystemService {
	if svc, ok := target.(*adminSystemService); ok {
		svc.betaUsers = store
	}
	return target
}

func (s *adminSystemService) Settings(ctx context.Context) ([]settings.Snapshot, error) {
	return s.flags.Snapshot(ctx), nil
}

func (s *adminSystemService) UpdateSetting(ctx context.Context, actor AdminActor, key string, req dto.SystemSettingRequest) (*settings.Snapshot, error) {
	key = strings.TrimSpace(key)
	if err := s.confirm(key, req); err != nil {
		return nil, err
	}

	before := s.flags.Value(ctx, key)
	if err := settings.Validate(key, req.Value); err != nil {
		return nil, validation(settingMessage(err))
	}

	if err := s.flags.Write(ctx, key, strings.TrimSpace(req.Value), strings.TrimSpace(req.Reason), actor.ID); err != nil {
		return nil, err
	}
	// Menjaga sinkronisasi saat admin memakai flag lama INVITE_ONLY agar tidak
	// tertimpa override ACCESS_MODE yang tertinggal di database.
	if key == settings.KeyInviteOnly {
		_ = s.store.Delete(ctx, settings.KeyAccessMode)
	}
	s.flags.Invalidate()

	if err := s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.SystemFlagChange,
		TargetType: "system_setting", TargetID: key,
		Reason: req.Reason, RequestID: actor.RequestID,
		Before: map[string]any{"key": key, "value": before},
		After:  map[string]any{"key": key, "value": strings.TrimSpace(req.Value)},
	}); err != nil {
		return nil, err
	}

	for _, item := range s.flags.Snapshot(ctx) {
		if item.Key == key {
			return &item, nil
		}
	}
	return nil, apperror.ErrNotFound
}

// ResetSetting menghapus override sehingga nilai environment berlaku lagi.
func (s *adminSystemService) ResetSetting(ctx context.Context, actor AdminActor, key string, req dto.SystemSettingRequest) error {
	key = strings.TrimSpace(key)
	if _, ok := settings.Lookup(key); !ok {
		return apperror.ErrNotFound
	}
	if err := s.confirm(key, req); err != nil {
		return err
	}
	if err := ValidateReason(audit.SystemFlagChange, req.Reason); err != nil {
		return err
	}

	before := s.flags.Value(ctx, key)
	if err := s.store.Delete(ctx, key); err != nil {
		return err
	}
	s.flags.Invalidate()

	after := s.flags.Value(ctx, key)
	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.SystemFlagChange,
		TargetType: "system_setting", TargetID: key,
		Reason: req.Reason, RequestID: actor.RequestID,
		Before: map[string]any{"key": key, "value": before, "source": "database"},
		After:  map[string]any{"key": key, "value": after, "source": "env"},
	})
}

func (s *adminSystemService) ListILA3BetaUsers(ctx context.Context) ([]dto.ILA3BetaUserDTO, error) {
	if s.betaUsers == nil {
		return []dto.ILA3BetaUserDTO{}, nil
	}
	users, err := s.betaUsers.ListILA3BetaUsers(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]dto.ILA3BetaUserDTO, 0, len(users))
	for _, u := range users {
		out = append(out, dto.ILA3BetaUserDTO{
			UserID:  u.ID,
			Name:    u.Name,
			Email:   u.Email,
			Tier:    u.Tier,
			Role:    u.Role,
			Allowed: u.ILA3BetaAllowed,
		})
	}
	return out, nil
}

func (s *adminSystemService) SetILA3BetaUser(ctx context.Context, actor AdminActor, req dto.SetILA3BetaUserRequest) (*dto.ILA3BetaUserDTO, error) {
	if s.betaUsers == nil {
		return nil, apperror.ErrServiceUnavailable
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if email == "" {
		return nil, validation("email pengguna wajib diisi")
	}
	u, err := s.betaUsers.SetILA3BetaByEmail(ctx, email, req.Allowed)
	if err != nil {
		return nil, err
	}
	reason := "Buka akses beta ILA 3.0 untuk " + u.Email
	if !req.Allowed {
		reason = "Cabut akses beta ILA 3.0 untuk " + u.Email
	}
	if err := s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.SystemFlagChange,
		TargetType: "user", TargetID: u.ID,
		Reason: reason, RequestID: actor.RequestID,
		Before: map[string]any{"email": u.Email, "ila3_beta_allowed": !req.Allowed},
		After:  map[string]any{"email": u.Email, "ila3_beta_allowed": req.Allowed},
	}); err != nil {
		return nil, err
	}
	return &dto.ILA3BetaUserDTO{
		UserID:  u.ID,
		Name:    u.Name,
		Email:   u.Email,
		Tier:    u.Tier,
		Role:    u.Role,
		Allowed: u.ILA3BetaAllowed,
	}, nil
}

// confirm mewajibkan pelaku mengetik ulang nama flag, sehingga flag berbahaya
// tidak berubah karena salah klik (plans/11 I4).
func (s *adminSystemService) confirm(key string, req dto.SystemSettingRequest) error {
	_, ok := settings.Lookup(key)
	if !ok {
		return apperror.ErrNotFound
	}
	if strings.TrimSpace(req.Confirm) != key {
		return validation("ketik ulang nama flag untuk konfirmasi")
	}
	// Aksi ini selalu berdampak ke jalur trading, jadi alasan wajib.
	if strings.TrimSpace(req.Reason) == "" {
		return validation("alasan perubahan wajib diisi")
	}
	return nil
}

// settingMessage menerjemahkan kesalahan validasi flag ke bahasa pengguna.
func settingMessage(err error) string {
	switch {
	case errors.Is(err, settings.ErrUnknownKey):
		return "flag tidak dikenal"
	case errors.Is(err, settings.ErrEmptyValue):
		return "nilai tidak boleh kosong"
	case errors.Is(err, settings.ErrOutOfRange):
		return "nilai di luar rentang yang diizinkan"
	default:
		return "nilai tidak sah untuk flag ini"
	}
}
