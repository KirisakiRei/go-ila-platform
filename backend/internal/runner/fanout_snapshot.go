package runner

import (
	"context"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

// fanoutBatchStore adalah antarmuka opsional pada Store untuk memuat data
// ratusan/ribuan akun dalam satu batch query sebelum fan-out paralel dimulai.
// Store lama / fakeStore di unit test tidak wajib mengimplementasikannya.
type fanoutBatchStore interface {
	ListAccountDailySummariesByAccounts(ctx context.Context, accountIDs []string, day string) (map[string]*model.AccountDailySummary, error)
	ListOpenPositionsByUsers(ctx context.Context, userIDs []string) (map[string][]model.Position, error)
	ListBrokerAccountsByUsers(ctx context.Context, userIDs []string) (map[string][]model.BrokerAccount, error)
}

// connectorSessionBatchReader adalah antarmuka opsional pada ConnectorRepo
// untuk membaca sesi konektor seluruh akun target dalam satu query batch.
type connectorSessionBatchReader interface {
	ListSessionsByAccounts(ctx context.Context, accountIDs []string) (map[string]*model.ConnectorSession, error)
}

// userSignalBatchStore adalah antarmuka opsional pada Store untuk memuat baris
// user_signal satu sinyal bagi sekumpulan user dalam satu query batch.
type userSignalBatchStore interface {
	ListUserSignalsBySignal(ctx context.Context, signalID string, userIDs []string) (map[string]*model.UserSignal, error)
}

// fanoutSnapshot menyimpan hasil pembacaan batch read-only untuk SATU sinyal
// READY_TO_ENTRY agar fan-out 200-1000+ akun tidak memicu ribuan query N+1/O(N^2).
// Semua field map (kecuali tierFeatures) bersifat read-only setelah build selesai.
type fanoutSnapshot struct {
	symbol string
	day    string

	pairSwitchOn      bool
	timeframeSwitchOn bool
	legalGateOn       bool

	hasStrategySwitches bool
	enabledStrategies   map[string]map[string]bool
	configuredAccounts  map[string]bool

	hasTimeframeSwitches bool
	timeframeSwitches    map[string]map[string]map[repository.TimeframeKey]repository.TimeframeState

	hasConnectorSessions bool
	connectorSessions    map[string]*model.ConnectorSession

	hasDailySummaries bool
	dailySummaries    map[string]*model.AccountDailySummary

	hasOpenPositions    bool
	openPositionsByUser map[string][]model.Position

	hasAccountsByUser bool
	accountsByUser    map[string][]model.BrokerAccount

	hasLegalPending    bool
	legalPendingByUser map[string]bool

	hasUserSignals   bool
	userSignalByUser map[string]*model.UserSignal

	hasPromoPairs   bool
	promoPairByUser map[string]*model.PromoPairRestriction

	tierFeatureMu sync.RWMutex
	tierFeatures  map[string]string
}

func (snap *fanoutSnapshot) tierFeature(ctx context.Context, reader TierFeatureReader, tier, key, fallback string) string {
	if reader == nil {
		return fallback
	}
	if snap == nil {
		return reader.Feature(ctx, tier, key, fallback)
	}
	cacheKey := tier + "|" + key + "|" + fallback
	snap.tierFeatureMu.RLock()
	if val, ok := snap.tierFeatures[cacheKey]; ok {
		snap.tierFeatureMu.RUnlock()
		return val
	}
	snap.tierFeatureMu.RUnlock()

	val := reader.Feature(ctx, tier, key, fallback)
	snap.tierFeatureMu.Lock()
	if snap.tierFeatures == nil {
		snap.tierFeatures = make(map[string]string, 16)
	}
	snap.tierFeatures[cacheKey] = val
	snap.tierFeatureMu.Unlock()
	return val
}

func (s *Service) buildFanoutSnapshot(
	ctx context.Context,
	signal *model.Signal,
	pairs []model.SubscriptionAccount,
	now time.Time,
) *fanoutSnapshot {
	if signal == nil {
		return nil
	}

	snap := &fanoutSnapshot{
		symbol:            signal.Symbol,
		day:               DayKey(now),
		pairSwitchOn:      s.pairSwitchActive(ctx),
		timeframeSwitchOn: s.timeframeSwitchActive(ctx),
		legalGateOn:       s.legalGateActive(ctx),
		tierFeatures:      make(map[string]string, 16),
	}

	// Muat saklar strategi & timeframe sekali untuk seluruh simbol (hilangkan O(N^2)).
	if snap.pairSwitchOn {
		enabled, err1 := s.store.EnabledAccountStrategies(ctx, signal.Symbol)
		configured, err2 := s.store.ConfiguredAccounts(ctx, signal.Symbol)
		if err1 == nil && err2 == nil {
			snap.hasStrategySwitches = true
			snap.enabledStrategies = enabled
			snap.configuredAccounts = configured
		} else {
			if err1 != nil {
				s.logger.Warn("gagal pre-load saklar metode akun", "symbol", signal.Symbol, "error", err1.Error())
			}
			if err2 != nil {
				s.logger.Warn("gagal pre-load daftar akun saklar metode", "symbol", signal.Symbol, "error", err2.Error())
			}
		}
	}

	if strings.TrimSpace(signal.Htf) != "" && strings.TrimSpace(signal.Ltf) != "" {
		if switches, err := s.store.TimeframeSwitches(ctx, signal.Symbol); err == nil {
			snap.hasTimeframeSwitches = true
			snap.timeframeSwitches = switches
		} else {
			s.logger.Warn("gagal pre-load saklar timeframe", "symbol", signal.Symbol, "error", err.Error())
		}
	}

	if len(pairs) == 0 {
		return snap
	}

	accountIDs := make([]string, 0, len(pairs))
	connectorAccIDs := make([]string, 0, len(pairs))
	userIDs := make([]string, 0, len(pairs))
	seenAcc := make(map[string]struct{}, len(pairs))
	seenUser := make(map[string]struct{}, len(pairs))

	for i := range pairs {
		acc := &pairs[i].Account
		if _, dup := seenAcc[acc.ID]; !dup {
			seenAcc[acc.ID] = struct{}{}
			accountIDs = append(accountIDs, acc.ID)
			via := strings.TrimSpace(acc.ExecutionVia)
			if model.IsMetaTraderBrokerType(acc.BrokerType) || (via != "" && via != model.ExecutionViaCloud) {
				connectorAccIDs = append(connectorAccIDs, acc.ID)
			}
		}
		uid := pairs[i].User.ID
		if _, dup := seenUser[uid]; !dup {
			seenUser[uid] = struct{}{}
			userIDs = append(userIDs, uid)
		}
	}

	if len(connectorAccIDs) > 0 && s.opts.ConnectorRepo != nil {
		if batchConn, ok := s.opts.ConnectorRepo.(connectorSessionBatchReader); ok {
			if sessions, err := batchConn.ListSessionsByAccounts(ctx, connectorAccIDs); err == nil {
				snap.hasConnectorSessions = true
				snap.connectorSessions = sessions
			} else {
				s.logger.Warn("gagal pre-load sesi konektor", "error", err.Error())
			}
		}
	}

	if batchStore, ok := s.store.(fanoutBatchStore); ok {
		if summaries, err := batchStore.ListAccountDailySummariesByAccounts(ctx, accountIDs, snap.day); err == nil {
			snap.hasDailySummaries = true
			snap.dailySummaries = summaries
		} else {
			s.logger.Warn("gagal pre-load kuota harian akun", "error", err.Error())
		}

		if openPos, err := batchStore.ListOpenPositionsByUsers(ctx, userIDs); err == nil {
			snap.hasOpenPositions = true
			snap.openPositionsByUser = openPos
		} else {
			s.logger.Warn("gagal pre-load posisi terbuka", "error", err.Error())
		}

		if accsByUser, err := batchStore.ListBrokerAccountsByUsers(ctx, userIDs); err == nil {
			snap.hasAccountsByUser = true
			snap.accountsByUser = accsByUser
		} else {
			s.logger.Warn("gagal pre-load daftar akun user", "error", err.Error())
		}
	}

	if snap.legalGateOn && s.opts.LegalGateBatch != nil {
		snap.legalPendingByUser = s.opts.LegalGateBatch(ctx, userIDs)
		snap.hasLegalPending = true
	}

	if s.opts.PromoPairRestrictions != nil {
		if loaded, err := s.opts.PromoPairRestrictions.ActivePromoPairRestrictionsByUsers(ctx, userIDs, now); err == nil {
			snap.hasPromoPairs = true
			snap.promoPairByUser = loaded
		} else {
			s.logger.Warn("gagal pre-load pembatasan pair promo", "error", err.Error())
		}
	}

	return snap
}

// buildIntermediateSnapshot memuat data read-only sekali untuk seluruh pemantau
// satu event radar tengah (WAIT_*) agar fanOutIntermediate berjalan dalam O(1) query.
func (s *Service) buildIntermediateSnapshot(
	ctx context.Context,
	signal *model.Signal,
	users []model.User,
	now time.Time,
) *fanoutSnapshot {
	if signal == nil {
		return nil
	}

	snap := &fanoutSnapshot{
		symbol:            signal.Symbol,
		day:               DayKey(now),
		pairSwitchOn:      s.pairSwitchActive(ctx),
		timeframeSwitchOn: s.timeframeSwitchActive(ctx),
		tierFeatures:      make(map[string]string, 8),
	}

	if snap.pairSwitchOn {
		enabled, err1 := s.store.EnabledAccountStrategies(ctx, signal.Symbol)
		configured, err2 := s.store.ConfiguredAccounts(ctx, signal.Symbol)
		if err1 == nil && err2 == nil {
			snap.hasStrategySwitches = true
			snap.enabledStrategies = enabled
			snap.configuredAccounts = configured
		} else {
			if err1 != nil {
				s.logger.Warn("gagal pre-load saklar metode akun (radar)", "symbol", signal.Symbol, "error", err1.Error())
			}
			if err2 != nil {
				s.logger.Warn("gagal pre-load daftar akun saklar metode (radar)", "symbol", signal.Symbol, "error", err2.Error())
			}
		}
	}

	if strings.TrimSpace(signal.Htf) != "" && strings.TrimSpace(signal.Ltf) != "" {
		if switches, err := s.store.TimeframeSwitches(ctx, signal.Symbol); err == nil {
			snap.hasTimeframeSwitches = true
			snap.timeframeSwitches = switches
		} else {
			s.logger.Warn("gagal pre-load saklar timeframe (radar)", "symbol", signal.Symbol, "error", err.Error())
		}
	}

	if len(users) == 0 {
		return snap
	}

	userIDs := make([]string, 0, len(users))
	seen := make(map[string]struct{}, len(users))
	for i := range users {
		uid := users[i].ID
		if uid == "" {
			continue
		}
		if _, dup := seen[uid]; !dup {
			seen[uid] = struct{}{}
			userIDs = append(userIDs, uid)
		}
	}

	if batchStore, ok := s.store.(fanoutBatchStore); ok {
		if openPos, err := batchStore.ListOpenPositionsByUsers(ctx, userIDs); err == nil {
			snap.hasOpenPositions = true
			snap.openPositionsByUser = openPos
		} else {
			s.logger.Warn("gagal pre-load posisi terbuka (radar)", "error", err.Error())
		}
		if accsByUser, err := batchStore.ListBrokerAccountsByUsers(ctx, userIDs); err == nil {
			snap.hasAccountsByUser = true
			snap.accountsByUser = accsByUser
		} else {
			s.logger.Warn("gagal pre-load daftar akun user (radar)", "error", err.Error())
		}
	}

	if usBatch, ok := s.store.(userSignalBatchStore); ok {
		if existingMap, err := usBatch.ListUserSignalsBySignal(ctx, signal.SignalID, userIDs); err == nil {
			snap.hasUserSignals = true
			snap.userSignalByUser = existingMap
		} else {
			s.logger.Warn("gagal pre-load status user_signal (radar)", "signal_id", signal.SignalID, "error", err.Error())
		}
	}

	if s.opts.PromoPairRestrictions != nil {
		if loaded, err := s.opts.PromoPairRestrictions.ActivePromoPairRestrictionsByUsers(ctx, userIDs, now); err == nil {
			snap.hasPromoPairs = true
			snap.promoPairByUser = loaded
		} else {
			s.logger.Warn("gagal pre-load pembatasan pair promo (radar)", "error", err.Error())
		}
	}

	return snap
}
