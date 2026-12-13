package service

import (
	"context"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/runner"
	"ila/backend/internal/timezone"
)

// Sesi pasar mengikuti NY/UTC; hanya hari akuntansi yang memakai zona lokal.
// Zona dibaca saat dipakai, bukan disalin saat init, agar DAILY_TZ yang
// diterapkan sebelum router dibuat benar-benar berlaku.

// Batas kuota harian yang ditampilkan bila tidak ada konfigurasi lain.
const defaultMaxDailyTrades = 2

// EngineStateReader membaca status koneksi engine yang ditulis Runner.
type EngineStateReader interface {
	ListEngines(ctx context.Context) ([]model.EngineState, error)
}

// DailySummaryReader membaca kuota harian per user.
type DailySummaryReader interface {
	FindDailySummary(ctx context.Context, userID, day string) (*model.DailySummary, error)
}

// AccountDailySummaryReader membaca kuota harian seluruh akun broker milik user
// dalam satu kueri batch untuk dashboard.
type AccountDailySummaryReader interface {
	ListAccountDailySummariesByUser(ctx context.Context, userID, day string) ([]model.AccountDailySummary, error)
}

// SystemService menyajikan status sistem untuk dashboard.
type SystemService interface {
	Status(ctx context.Context, userID string) (*dto.SystemStatus, error)
}

type systemService struct {
	accounts  BrokerAccountRepository
	states    BrokerAccountStateLister
	engines   EngineStateReader
	daily     DailySummaryReader
	positions PositionLister
	// legal melaporkan persetujuan dokumen yang belum lengkap.
	legal     LegalStatusReader
	maxTrades int
	clock     func() time.Time
}

// LegalStatusReader membaca status persetujuan legal sebuah akun.
type LegalStatusReader interface {
	Pending(ctx context.Context, userID string) ([]dto.LegalPendingItem, error)
}

// SystemServiceDeps mengumpulkan dependensi service status sistem.
type SystemServiceDeps struct {
	Accounts  BrokerAccountRepository
	States    BrokerAccountStateLister
	Engines   EngineStateReader
	Daily     DailySummaryReader
	Positions PositionLister
	Legal     LegalStatusReader
	MaxTrades int
	Clock     func() time.Time
}

// NewSystemService membuat service status sistem.
func NewSystemService(deps SystemServiceDeps) SystemService {
	clock := deps.Clock
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	maxTrades := deps.MaxTrades
	if maxTrades <= 0 {
		maxTrades = defaultMaxDailyTrades
	}
	return &systemService{
		accounts:  deps.Accounts,
		states:    deps.States,
		engines:   deps.Engines,
		daily:     deps.Daily,
		positions: deps.Positions,
		legal:     deps.Legal,
		maxTrades: maxTrades,
		clock:     clock,
	}
}

// Status merangkum pasar, engine, broker, dan kuota harian user.
func (s *systemService) Status(ctx context.Context, userID string) (*dto.SystemStatus, error) {
	now := s.clock()

	engines, err := s.engines.ListEngines(ctx)
	if err != nil {
		return nil, err
	}

	status := &dto.SystemStatus{
		ServerTime:     now,
		ServerTimePair: dto.NewTimePair(now),
		DailyTimezone:  timezone.NY.String(),
		Market:         dto.MarketStatus{State: "UNKNOWN", Label: "Tidak diketahui"},
		Engines:        make([]dto.EngineStatus, 0, len(engines)),
	}

	for _, engine := range engines {
		status.Engines = append(status.Engines, dto.EngineStatus{
			Strategy:      engine.Strategy,
			Connected:     engine.Connected,
			EngineVersion: engine.EngineVersion,
			LastError:     engine.LastError,
			LastSeenAt:    engine.LastSeenAt,
		})

		// Status pasar dilaporkan engine mana pun yang aktif; ILA 2.0 diprioritaskan.
		if engine.MarketState != "" && (status.Market.State == "UNKNOWN" || engine.Strategy == "ila-2.0") {
			status.Market = dto.MarketStatus{
				State:     engine.MarketState,
				Label:     marketLabel(engine.MarketState),
				UpdatedAt: engine.MarkedAt,
			}
		}
	}

	accounts, err := s.accounts.ListByUser(ctx, userID)
	if err != nil {
		return nil, err
	}

	brokers, err := s.brokerStatus(ctx, userID, accounts)
	if err != nil {
		return nil, err
	}
	status.Brokers = brokers

	daily, dailyByAccount, err := s.dailyStatus(ctx, userID, accounts, now)
	if err != nil {
		return nil, err
	}
	status.Daily = daily
	if len(dailyByAccount) > 0 {
		status.DailyByAccount = dailyByAccount
	}

	// Dokumen wajib yang belum disetujui menahan eksekusi dan pembayaran.
	if s.legal != nil {
		pending, err := s.legal.Pending(ctx, userID)
		if err != nil {
			return nil, err
		}
		status.LegalBlocked = len(pending) > 0
	}

	return status, nil
}

// brokerStatus menghitung akun yang terhubung dari telemetry terakhir.
func (s *systemService) brokerStatus(ctx context.Context, userID string, accounts []model.BrokerAccount) (dto.BrokerStatus, error) {
	out := dto.BrokerStatus{Total: len(accounts)}
	if len(accounts) == 0 {
		return out, nil
	}

	states, err := s.states.ListByUser(ctx, userID)
	if err != nil {
		return dto.BrokerStatus{}, err
	}

	connected := make(map[string]bool, len(states))
	for _, state := range states {
		connected[state.BrokerAccountID] = state.Connected
		if state.LastError != "" {
			out.AnyError = true
		}
	}

	for _, account := range accounts {
		if connected[account.ID] {
			out.Connected++
		}
	}
	return out, nil
}

// dailyStatus menyusun kuota hari ini dalam WIB, baik agregat maupun per akun broker.
func (s *systemService) dailyStatus(ctx context.Context, userID string, accounts []model.BrokerAccount, now time.Time) (dto.DailyResponse, map[string]dto.DailyResponse, error) {
	day := runner.DayKey(now)
	// Tengah malam hari akuntansi, disajikan dalam WIB dan NY.
	dayStart := runner.DayStart(now)
	dayPair := dto.NewTimePair(dayStart)

	open, err := s.positions.FindOpenByUser(ctx, userID)
	if err != nil {
		return dto.DailyResponse{}, nil, err
	}

	openByAccount := make(map[string]int, len(accounts))
	for _, pos := range open {
		if pos.BrokerAccountID != "" {
			openByAccount[pos.BrokerAccountID]++
		}
	}

	if reader, ok := s.daily.(AccountDailySummaryReader); ok && len(accounts) > 0 {
		rows, listErr := reader.ListAccountDailySummariesByUser(ctx, userID, day)
		if listErr != nil {
			return dto.DailyResponse{}, nil, listErr
		}
		summaryByAccount := make(map[string]model.AccountDailySummary, len(rows))
		for _, row := range rows {
			summaryByAccount[row.BrokerAccountID] = row
		}

		perAccount := make(map[string]dto.DailyResponse, len(accounts))
		agg := dto.DailyResponse{
			Day:       day,
			DayPair:   dayPair,
			OpenCount: len(open),
		}
		activeCount := 0
		lockedActiveCount := 0
		var lastLockReason string
		var lastLockedAt *time.Time

		for _, acc := range accounts {
			maxT := acc.MaxDailyTrades
			if maxT <= 0 {
				maxT = s.maxTrades
			}
			sum := summaryByAccount[acc.ID]
			item := dto.DailyResponse{
				Day:         day,
				DayPair:     dayPair,
				MaxTrades:   maxT,
				OpenCount:   openByAccount[acc.ID],
				TotalTrades: sum.TotalTrades,
				WinCount:    sum.WinCount,
				LossCount:   sum.LossCount,
			}
			if sum.LockedAt != nil {
				item.Locked = true
				item.LockReason = sum.LockReason
				item.LockedAt = sum.LockedAt
			}
			perAccount[acc.ID] = item

			if acc.IsActive {
				activeCount++
				agg.MaxTrades += item.MaxTrades
				agg.TotalTrades += item.TotalTrades
				agg.WinCount += item.WinCount
				agg.LossCount += item.LossCount
				if item.Locked {
					lockedActiveCount++
					lastLockReason = item.LockReason
					lastLockedAt = item.LockedAt
				}
			}
		}

		if activeCount == 0 {
			// Semua akun nonaktif: tampilkan ringkasan akun pertama agar tetap informatif.
			first := perAccount[accounts[0].ID]
			return first, perAccount, nil
		}
		if activeCount == 1 {
			for _, acc := range accounts {
				if acc.IsActive {
					return perAccount[acc.ID], perAccount, nil
				}
			}
		}
		if lockedActiveCount == activeCount {
			agg.Locked = true
			agg.LockReason = lastLockReason
			agg.LockedAt = lastLockedAt
		}
		return agg, perAccount, nil
	}

	// Fallback kompatibilitas saat belum ada akun broker atau reader hanya mendukung ringkasan user.
	summary, err := s.daily.FindDailySummary(ctx, userID, day)
	if err != nil {
		return dto.DailyResponse{}, nil, err
	}

	out := dto.DailyResponse{
		Day:         day,
		DayPair:     dayPair,
		MaxTrades:   s.maxTrades,
		OpenCount:   len(open),
		TotalTrades: summary.TotalTrades,
		WinCount:    summary.WinCount,
		LossCount:   summary.LossCount,
	}
	if summary.LockedAt != nil {
		out.Locked = true
		out.LockReason = summary.LockReason
		out.LockedAt = summary.LockedAt
	}
	return out, nil, nil
}

// marketLabel memberi keterangan bahasa manusia atas status pasar.
func marketLabel(state string) string {
	switch state {
	case "OPEN":
		return "Pasar buka"
	case "CLOSED":
		return "Pasar tutup"
	case "ROLLOVER":
		return "Jeda rollover"
	default:
		return "Tidak diketahui"
	}
}
