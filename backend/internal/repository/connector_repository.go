package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

// ConnectorRepository menangani persistensi sesi, perintah, dan sinkronisasi
// posisi dari Local Connector (MT5 EA, Desktop Windows, Android APK).
type ConnectorRepository interface {
	FindAccountByTokenHash(ctx context.Context, tokenHash string) (*model.BrokerAccount, error)
	FindAccountByID(ctx context.Context, accountID string) (*model.BrokerAccount, error)
	UpdateAccountConnectorFields(ctx context.Context, account *model.BrokerAccount) error

	FindSessionByAccount(ctx context.Context, accountID string) (*model.ConnectorSession, error)
	ListSessionsByAccounts(ctx context.Context, accountIDs []string) (map[string]*model.ConnectorSession, error)
	ListSessionsByUser(ctx context.Context, userID string) ([]model.ConnectorSession, error)
	UpsertSession(ctx context.Context, session *model.ConnectorSession) error
	UpdateSessionFCMToken(ctx context.Context, accountID, fcmToken string) error
	DeleteSessionByAccount(ctx context.Context, accountID string) error

	EnqueueCommand(ctx context.Context, cmd *model.ConnectorCommand) (bool, error)
	ListPendingCommands(ctx context.Context, accountID string, now time.Time) ([]model.ConnectorCommand, error)
	ClaimCommand(ctx context.Context, cmdID, accountID, deviceID string, now time.Time) (*model.ConnectorCommand, bool, error)
	CompleteCommand(ctx context.Context, cmdID, accountID, status, resultJSON string) error
	ExpireDuePendingCommands(ctx context.Context, now time.Time) ([]model.ConnectorCommand, error)
	FindCommand(ctx context.Context, cmdID, accountID string) (*model.ConnectorCommand, error)

	RecordEventIfNew(ctx context.Context, entry *model.ConnectorEventLog) (bool, error)

	FindOpenPositionByTicket(ctx context.Context, accountID, ticket string) (*model.Position, error)
	ListOpenPositionsByAccount(ctx context.Context, accountID string) ([]model.Position, error)
	CreatePosition(ctx context.Context, pos *model.Position) error
	UpdatePosition(ctx context.Context, pos *model.Position) error
	ClosePositionIfOpen(ctx context.Context, pos *model.Position) (bool, error)

	CompleteExecution(ctx context.Context, key, positionID string) error
	FailExecution(ctx context.Context, key, reason string) error
	IncrementAccountDailyTrade(ctx context.Context, userID, accountID, dayKey string) error
	RecordAccountDailyOutcome(ctx context.Context, userID, accountID, dayKey string, won bool) (*model.AccountDailySummary, error)
	LockAccountDaily(ctx context.Context, userID, accountID, dayKey, reason string) error
	UpdateUserSignalPosition(ctx context.Context, userID, signalID, positionID, accountID string) error
	UpdateUserSignalRejected(ctx context.Context, userID, signalID, reason string) error
	UpsertBrokerAccountState(ctx context.Context, state *model.BrokerAccountState) error
}

type connectorRepository struct {
	db *gorm.DB
}

func NewConnectorRepository(db *gorm.DB) ConnectorRepository {
	return &connectorRepository{db: db}
}

func (r *connectorRepository) FindAccountByTokenHash(ctx context.Context, tokenHash string) (*model.BrokerAccount, error) {
	var acc model.BrokerAccount
	err := r.db.WithContext(ctx).
		Where("connector_token_hash = ?", tokenHash).
		First(&acc).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrUnauthorized
		}
		return nil, fmt.Errorf("membaca akun konektor: %w", err)
	}
	return &acc, nil
}

func (r *connectorRepository) FindAccountByID(ctx context.Context, accountID string) (*model.BrokerAccount, error) {
	var acc model.BrokerAccount
	err := r.db.WithContext(ctx).Where("id = ?", accountID).First(&acc).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca akun broker: %w", err)
	}
	return &acc, nil
}

func (r *connectorRepository) UpdateAccountConnectorFields(ctx context.Context, account *model.BrokerAccount) error {
	return r.db.WithContext(ctx).
		Model(&model.BrokerAccount{}).
		Where("id = ?", account.ID).
		Updates(map[string]any{
			"execution_via":        account.ExecutionVia,
			"is_prop_firm":         account.IsPropFirm,
			"connector_type":       account.ConnectorType,
			"connector_token_hash": account.ConnectorTokenHash,
			"connector_magic":      account.ConnectorMagic,
			"external_account_id":  account.ExternalAccountID,
			"last_verified_at":     account.LastVerifiedAt,
			"last_error":           account.LastError,
		}).Error
}

func (r *connectorRepository) FindSessionByAccount(ctx context.Context, accountID string) (*model.ConnectorSession, error) {
	var sess model.ConnectorSession
	err := r.db.WithContext(ctx).
		Where("broker_account_id = ?", accountID).
		First(&sess).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca sesi konektor: %w", err)
	}
	return &sess, nil
}

func (r *connectorRepository) ListSessionsByAccounts(ctx context.Context, accountIDs []string) (map[string]*model.ConnectorSession, error) {
	out := make(map[string]*model.ConnectorSession, len(accountIDs))
	if len(accountIDs) == 0 {
		return out, nil
	}
	const chunkSize = 500
	for start := 0; start < len(accountIDs); start += chunkSize {
		end := start + chunkSize
		if end > len(accountIDs) {
			end = len(accountIDs)
		}
		var rows []model.ConnectorSession
		if err := r.db.WithContext(ctx).
			Where("broker_account_id IN ?", accountIDs[start:end]).
			Find(&rows).Error; err != nil {
			return nil, fmt.Errorf("membaca batch sesi konektor: %w", err)
		}
		for i := range rows {
			sess := rows[i]
			out[sess.BrokerAccountID] = &sess
		}
	}
	return out, nil
}

func (r *connectorRepository) ListSessionsByUser(ctx context.Context, userID string) ([]model.ConnectorSession, error) {
	var list []model.ConnectorSession
	if err := r.db.WithContext(ctx).
		Where("user_id = ?", userID).
		Find(&list).Error; err != nil {
		return nil, fmt.Errorf("membaca daftar sesi konektor: %w", err)
	}
	return list, nil
}

func (r *connectorRepository) UpsertSession(ctx context.Context, session *model.ConnectorSession) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var existing model.ConnectorSession
		// Unscoped agar baris soft-deleted lama (jika ada) dihidupkan kembali,
		// bukan menabrak uniqueIndex broker_account_id saat INSERT.
		err := tx.Unscoped().Where("broker_account_id = ?", session.BrokerAccountID).First(&existing).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return tx.Create(session).Error
		}
		wasDeleted := existing.DeletedAt.Valid
		existing.DeletedAt = gorm.DeletedAt{}
		existing.UserID = session.UserID
		existing.DeviceID = session.DeviceID
		existing.DeviceName = session.DeviceName
		existing.ClientType = session.ClientType
		existing.ClientVersion = session.ClientVersion
		if wasDeleted || session.BrokerLoginBound != "" {
			existing.BrokerLoginBound = session.BrokerLoginBound
		}
		if wasDeleted || session.BrokerServer != "" {
			existing.BrokerServer = session.BrokerServer
		}
		existing.LastHeartbeatAt = session.LastHeartbeatAt
		existing.LatencyMS = session.LatencyMS
		existing.Balance = session.Balance
		existing.Equity = session.Equity
		if wasDeleted || session.Currency != "" {
			existing.Currency = session.Currency
		}
		existing.OpenPositionsCount = session.OpenPositionsCount
		if wasDeleted || (session.SymbolsJSON != "" && session.SymbolsJSON != "[]") {
			existing.SymbolsJSON = session.SymbolsJSON
		}
		if wasDeleted || session.FCMToken != "" {
			existing.FCMToken = session.FCMToken
		}
		return tx.Unscoped().Save(&existing).Error
	})
}

func (r *connectorRepository) UpdateSessionFCMToken(ctx context.Context, accountID, fcmToken string) error {
	res := r.db.WithContext(ctx).
		Model(&model.ConnectorSession{}).
		Where("broker_account_id = ?", accountID).
		Update("fcm_token", fcmToken)
	return res.Error
}

func (r *connectorRepository) DeleteSessionByAccount(ctx context.Context, accountID string) error {
	// Hard-delete sesi lama agar tidak meninggalkan baris soft-deleted yang
	// mengunci uniqueIndex broker_account_id saat perangkat baru menyambung.
	return r.db.WithContext(ctx).
		Unscoped().
		Where("broker_account_id = ?", accountID).
		Delete(&model.ConnectorSession{}).Error
}

func (r *connectorRepository) EnqueueCommand(ctx context.Context, cmd *model.ConnectorCommand) (bool, error) {
	res := r.db.WithContext(ctx).
		Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "idempotency_key"}}, DoNothing: true}).
		Create(cmd)
	if res.Error != nil {
		return false, fmt.Errorf("menyimpan perintah konektor: %w", res.Error)
	}
	return res.RowsAffected > 0, nil
}

func (r *connectorRepository) ListPendingCommands(ctx context.Context, accountID string, now time.Time) ([]model.ConnectorCommand, error) {
	var list []model.ConnectorCommand
	err := r.db.WithContext(ctx).
		Where("broker_account_id = ? AND status = ? AND expires_at > ?", accountID, model.ConnectorCmdPending, now).
		Order("created_at ASC").
		Limit(10).
		Find(&list).Error
	if err != nil {
		return nil, fmt.Errorf("membaca antrean perintah konektor: %w", err)
	}
	return list, nil
}

func (r *connectorRepository) ClaimCommand(ctx context.Context, cmdID, accountID, deviceID string, now time.Time) (*model.ConnectorCommand, bool, error) {
	res := r.db.WithContext(ctx).
		Model(&model.ConnectorCommand{}).
		Where("id = ? AND broker_account_id = ? AND status = ? AND expires_at > ?",
			cmdID, accountID, model.ConnectorCmdPending, now).
		Updates(map[string]any{
			"status":            model.ConnectorCmdClaimed,
			"claimed_by_device": deviceID,
			"claimed_at":        now,
		})
	if res.Error != nil {
		return nil, false, fmt.Errorf("mengklaim perintah konektor: %w", res.Error)
	}
	if res.RowsAffected == 0 {
		return nil, false, nil
	}
	cmd, err := r.FindCommand(ctx, cmdID, accountID)
	if err != nil {
		return nil, false, err
	}
	return cmd, true, nil
}

func (r *connectorRepository) CompleteCommand(ctx context.Context, cmdID, accountID, status, resultJSON string) error {
	res := r.db.WithContext(ctx).
		Model(&model.ConnectorCommand{}).
		Where("id = ? AND broker_account_id = ?", cmdID, accountID).
		Updates(map[string]any{
			"status":      status,
			"result_json": resultJSON,
		})
	return res.Error
}

// ExpireDuePendingCommands menandai perintah PENDING yang telah melewati expires_at
// menjadi EXPIRED secara atomik per baris agar tidak diproses ganda oleh runner lain.
func (r *connectorRepository) ExpireDuePendingCommands(ctx context.Context, now time.Time) ([]model.ConnectorCommand, error) {
	var due []model.ConnectorCommand
	if err := r.db.WithContext(ctx).
		Where("status = ? AND expires_at <= ?", model.ConnectorCmdPending, now).
		Order("created_at ASC").
		Limit(50).
		Find(&due).Error; err != nil {
		return nil, fmt.Errorf("membaca perintah konektor kedaluwarsa: %w", err)
	}
	expired := make([]model.ConnectorCommand, 0, len(due))
	for _, cmd := range due {
		res := r.db.WithContext(ctx).
			Model(&model.ConnectorCommand{}).
			Where("id = ? AND status = ?", cmd.ID, model.ConnectorCmdPending).
			Update("status", model.ConnectorCmdExpired)
		if res.Error != nil {
			return expired, fmt.Errorf("menandai perintah kedaluwarsa: %w", res.Error)
		}
		if res.RowsAffected > 0 {
			cmd.Status = model.ConnectorCmdExpired
			expired = append(expired, cmd)
		}
	}
	return expired, nil
}

func (r *connectorRepository) FindCommand(ctx context.Context, cmdID, accountID string) (*model.ConnectorCommand, error) {
	var cmd model.ConnectorCommand
	err := r.db.WithContext(ctx).
		Where("id = ? AND broker_account_id = ?", cmdID, accountID).
		First(&cmd).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca perintah konektor: %w", err)
	}
	return &cmd, nil
}

func (r *connectorRepository) RecordEventIfNew(ctx context.Context, entry *model.ConnectorEventLog) (bool, error) {
	res := r.db.WithContext(ctx).
		Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "event_key"}}, DoNothing: true}).
		Create(entry)
	if res.Error != nil {
		return false, fmt.Errorf("mencatat event konektor: %w", res.Error)
	}
	return res.RowsAffected > 0, nil
}

func (r *connectorRepository) FindOpenPositionByTicket(ctx context.Context, accountID, ticket string) (*model.Position, error) {
	var pos model.Position
	err := r.db.WithContext(ctx).
		Where("broker_account_id = ? AND ticket_number = ? AND status = ?", accountID, ticket, model.PositionStatusOpen).
		First(&pos).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca posisi terbuka: %w", err)
	}
	return &pos, nil
}

func (r *connectorRepository) ListOpenPositionsByAccount(ctx context.Context, accountID string) ([]model.Position, error) {
	var list []model.Position
	err := r.db.WithContext(ctx).
		Where("broker_account_id = ? AND status = ?", accountID, model.PositionStatusOpen).
		Find(&list).Error
	if err != nil {
		return nil, fmt.Errorf("membaca daftar posisi terbuka: %w", err)
	}
	return list, nil
}

func (r *connectorRepository) CreatePosition(ctx context.Context, pos *model.Position) error {
	return r.db.WithContext(ctx).Create(pos).Error
}

func (r *connectorRepository) UpdatePosition(ctx context.Context, pos *model.Position) error {
	return r.db.WithContext(ctx).Save(pos).Error
}

// ClosePositionIfOpen menutup posisi secara atomik hanya bila statusnya masih OPEN.
// Mengembalikan true hanya untuk pemanggil pertama agar event real-time dan sync
// berkala tidak pernah mencatat win_count/loss_count dua kali untuk satu posisi.
func (r *connectorRepository) ClosePositionIfOpen(ctx context.Context, pos *model.Position) (bool, error) {
	now := time.Now().UTC()
	res := r.db.WithContext(ctx).
		Model(&model.Position{}).
		Where("id = ? AND status = ?", pos.ID, model.PositionStatusOpen).
		Updates(map[string]any{
			"status":      pos.Status,
			"exit_price":  pos.ExitPrice,
			"profit_loss": pos.ProfitLoss,
			"outcome_r":   pos.OutcomeR,
			"closed_at":   pos.ClosedAt,
			"updated_at":  now,
		})
	if res.Error != nil {
		return false, fmt.Errorf("menutup posisi konektor: %w", res.Error)
	}
	return res.RowsAffected > 0, nil
}

func (r *connectorRepository) CompleteExecution(ctx context.Context, key, positionID string) error {
	now := time.Now().UTC()
	return r.db.WithContext(ctx).
		Model(&model.ExecutionRecord{}).
		Where("idempotency_key = ?", key).
		Updates(map[string]any{
			"status":       "COMPLETED",
			"position_id":  positionID,
			"completed_at": &now,
		}).Error
}

func (r *connectorRepository) FailExecution(ctx context.Context, key, reason string) error {
	now := time.Now().UTC()
	return r.db.WithContext(ctx).
		Model(&model.ExecutionRecord{}).
		Where("idempotency_key = ?", key).
		Updates(map[string]any{
			"status":         "FAILED",
			"failure_reason": reason,
			"completed_at":   &now,
		}).Error
}

func (r *connectorRepository) IncrementAccountDailyTrade(ctx context.Context, userID, accountID, dayKey string) error {
	now := time.Now().UTC()
	return r.db.WithContext(ctx).
		Clauses(clause.OnConflict{
			Columns: []clause.Column{{Name: "broker_account_id"}, {Name: "day"}},
			DoUpdates: clause.Assignments(map[string]any{
				"total_trades": gorm.Expr("account_daily_summary.total_trades + 1"),
				"updated_at":   now,
			}),
		}).
		Create(&model.AccountDailySummary{
			BrokerAccountID: accountID,
			UserID:          userID,
			Day:             dayKey,
			TotalTrades:     1,
			UpdatedAt:       now,
		}).Error
}

func (r *connectorRepository) RecordAccountDailyOutcome(ctx context.Context, userID, accountID, dayKey string, won bool) (*model.AccountDailySummary, error) {
	now := time.Now().UTC()
	column := "loss_count"
	winInit, lossInit := 0, 1
	if won {
		column = "win_count"
		winInit, lossInit = 1, 0
	}

	if err := r.db.WithContext(ctx).
		Clauses(clause.OnConflict{
			Columns: []clause.Column{{Name: "broker_account_id"}, {Name: "day"}},
			DoUpdates: clause.Assignments(map[string]any{
				column:       gorm.Expr(fmt.Sprintf("account_daily_summary.%s + 1", column)),
				"updated_at": now,
			}),
		}).
		Create(&model.AccountDailySummary{
			BrokerAccountID: accountID,
			UserID:          userID,
			Day:             dayKey,
			WinCount:        winInit,
			LossCount:       lossInit,
			UpdatedAt:       now,
		}).Error; err != nil {
		return nil, fmt.Errorf("mencatat hasil harian akun konektor: %w", err)
	}

	var summary model.AccountDailySummary
	if err := r.db.WithContext(ctx).
		Where("broker_account_id = ? AND day = ?", accountID, dayKey).
		First(&summary).Error; err != nil {
		return nil, fmt.Errorf("membaca ringkasan harian akun konektor: %w", err)
	}
	return &summary, nil
}

func (r *connectorRepository) LockAccountDaily(ctx context.Context, userID, accountID, dayKey, reason string) error {
	now := time.Now().UTC()
	return r.db.WithContext(ctx).
		Clauses(clause.OnConflict{
			Columns: []clause.Column{{Name: "broker_account_id"}, {Name: "day"}},
			DoUpdates: clause.Assignments(map[string]any{
				"locked_at":   now,
				"lock_reason": reason,
				"updated_at":  now,
			}),
		}).
		Create(&model.AccountDailySummary{
			BrokerAccountID: accountID,
			UserID:          userID,
			Day:             dayKey,
			LockedAt:        &now,
			LockReason:      reason,
			UpdatedAt:       now,
		}).Error
}

func (r *connectorRepository) UpdateUserSignalPosition(ctx context.Context, userID, signalID, positionID, accountID string) error {
	if signalID == "" {
		return nil
	}
	updates := map[string]any{
		"status":        "CONSUMED",
		"position_id":   positionID,
		"reject_reason": "",
	}
	if strings.TrimSpace(accountID) != "" {
		updates["broker_account_id"] = strings.TrimSpace(accountID)
	}
	return r.db.WithContext(ctx).
		Model(&model.UserSignal{}).
		Where("user_id = ? AND signal_id = ?", userID, signalID).
		Updates(updates).Error
}

// UpdateUserSignalRejected menulis alasan penolakan asli dari konektor/broker lokal
// ke user_signal hanya jika belum ada posisi terbuka yang berhasil tercatat untuk sinyal ini.
func (r *connectorRepository) UpdateUserSignalRejected(ctx context.Context, userID, signalID, reason string) error {
	if signalID == "" || strings.TrimSpace(reason) == "" {
		return nil
	}
	now := time.Now().UTC()
	return r.db.WithContext(ctx).
		Model(&model.UserSignal{}).
		Where("user_id = ? AND signal_id = ? AND (position_id IS NULL OR position_id = '')", userID, signalID).
		Updates(map[string]any{
			"status":        model.SignalStatusRejected,
			"reject_reason": strings.TrimSpace(reason),
			"decided_at":    &now,
		}).Error
}

func (r *connectorRepository) UpsertBrokerAccountState(ctx context.Context, state *model.BrokerAccountState) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var existing model.BrokerAccountState
		err := tx.Where("broker_account_id = ?", state.BrokerAccountID).First(&existing).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return tx.Create(state).Error
		}
		if err != nil {
			return err
		}
		existing.Connected = state.Connected
		if state.Balance > 0 || state.Equity > 0 {
			existing.Balance = state.Balance
			existing.Equity = state.Equity
			existing.FreeMargin = state.FreeMargin
		}
		if state.Currency != "" {
			existing.Currency = state.Currency
		}
		existing.LastSyncedAt = state.LastSyncedAt
		existing.LastError = state.LastError
		return tx.Save(&existing).Error
	})
}
