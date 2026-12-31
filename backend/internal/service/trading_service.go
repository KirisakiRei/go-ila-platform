package service

import (
	"context"
	"strings"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/runner"
	"ila/backend/internal/snapshot"
)

// FreeTierDelay adalah jeda tampil sinyal untuk tier Free.
// Sesuai Plan 30, tier Free tidak diberi delay (0 menit); pembedaan ada pada
// batas 1 pair, 2 cycle, dan strategi ILA 2.0 tanpa eksekusi broker.
const FreeTierDelay = 0 * time.Minute

// Batas jumlah baris yang dikembalikan daftar dashboard.
const (
	DefaultSignalLimit   = 50
	DefaultPositionLimit = 100

	// DefaultRadarLimit membatasi jumlah baris radar yang dikirim. Radar tidak
	// memakai DefaultSignalLimit karena jumlahnya sebanding dengan jumlah slot
	// yang pernah berjalan, bukan dengan riwayat sinyal.
	DefaultRadarLimit = 200
)

// SignalLister membaca sinyal yang relevan bagi user.
type SignalLister interface {
	ListForUser(ctx context.Context, userID string, since time.Time, limit int) ([]model.Signal, error)
	// ListRadarForUser membaca baris radar terpisah dari riwayat supaya keduanya
	// tidak saling memakan jatah limit.
	ListRadarForUser(ctx context.Context, userID string, batas int) ([]model.Signal, error)
}

// filteredSignalLister adalah ekstensi opsional SignalLister agar filter
// pair/metode/cycle dieksekusi langsung di database dengan index.
type filteredSignalLister interface {
	ListForUserFiltered(ctx context.Context, userID string, since time.Time, limit int, filter repository.SignalListFilter) ([]model.Signal, error)
}

// SignalsQuery mendefinisikan filter opsional untuk endpoint GET /api/v1/signals.
type SignalsQuery struct {
	Limit        int
	Symbol       string
	FeedSource   string
	Strategy     string
	Htf          string
	Ltf          string
	IncludeRadar *bool
}

type positionSourceReader interface {
	FindPositionSources(ctx context.Context, signalIDs []string) (map[string]model.Signal, error)
}

// PositionLister membaca posisi user.
type PositionLister interface {
	ListByUser(ctx context.Context, userID string, limit int) ([]model.Position, error)
	FindOpenByUser(ctx context.Context, userID string) ([]model.Position, error)
}

// UserSignalReader membaca status sinyal per user.
type UserSignalReader interface {
	FindUserSignal(ctx context.Context, userID, signalID string) (*model.UserSignal, error)
}

// batchUserSignalReader adalah perluasan opsional untuk membaca banyak sinyal
// sekaligus dalam satu query SQL (menghindari N+1 pada daftar sinyal).
type batchUserSignalReader interface {
	FindUserSignals(ctx context.Context, userID string, signalIDs []string) (map[string]model.UserSignal, error)
}

// executedAccountsBatchReader membaca daftar akun broker yang sudah mengklaim
// atau menyelesaikan eksekusi untuk sekumpulan signal_id dalam satu query.
type executedAccountsBatchReader interface {
	ListExecutedAccountsBySignals(ctx context.Context, userID string, signalIDs []string) (map[string][]string, error)
}

// SignalSnapshotReader membaca arsip potongan candle historis per setup sinyal.
type SignalSnapshotReader interface {
	FindBySignalOrCanonical(ctx context.Context, signalID, canonicalID string) (*model.SignalCandleSnapshot, error)
}

// SignalSetupReader membaca data setup terstruktur terpisah untuk ILA 2.0 & ILA 3.0.
type SignalSetupReader interface {
	FindILA2BySignalID(ctx context.Context, signalID string) (*model.SignalSetupILA2, error)
	FindILA3BySignalID(ctx context.Context, signalID string) (*model.SignalSetupILA3, error)
}

// TradingService menyajikan sinyal dan posisi untuk dashboard.
type TradingService interface {
	Signals(ctx context.Context, userID string, limit int) ([]dto.SignalResponse, error)
	SignalsFiltered(ctx context.Context, userID string, query SignalsQuery) ([]dto.SignalResponse, error)
	Positions(ctx context.Context, userID string, limit int) ([]dto.PositionResponse, error)
	// ExportPositions menyiapkan riwayat posisi sebagai CSV.
	ExportPositions(ctx context.Context, userID string, from, to time.Time) (*PositionExport, error)
	// Journal menyusun jurnal eksekusi: posisi, ringkasan, dan peluang terlewat.
	Journal(ctx context.Context, userID string, query JournalQuery) (*dto.JournalResponse, error)
	// JournalPositionDetail menyajikan detail 1 posisi + sinyal + setup terstruktur.
	JournalPositionDetail(ctx context.Context, userID, positionID string) (*dto.JournalPositionDetailResponse, error)
	// JournalSkippedDetail menyajikan detail 1 sinyal tidak tereksekusi + sinyal + setup terstruktur.
	JournalSkippedDetail(ctx context.Context, userID, signalID string) (*dto.JournalSkippedDetailResponse, error)
	// SignalDetail menyajikan detail 1 riwayat sinyal beserta setup terstruktur.
	SignalDetail(ctx context.Context, userID, signalID string) (*dto.SignalDetailResponse, error)
	// SignalCandleSnapshot membaca arsip candle HTF+LTF terkompresi untuk 1 setup sinyal.
	SignalCandleSnapshot(ctx context.Context, userID, signalID string) (*dto.SignalCandleSnapshotResponse, error)
}

type tradingService struct {
	users      UserRepository
	signals    SignalLister
	positions  PositionLister
	userSignal UserSignalReader
	clock      func() time.Time
	// journal dan signalDetail disuntikkan lewat WithJournal agar pemanggil
	// lama (dan pengujian yang sudah ada) tetap sah tanpa perubahan.
	journal      JournalRepositoryReader
	signalDetail SignalDetailReader
	// timeframes dan accounts opsional dipakai menyaring sinyal & radar sesuai
	// filter Bias & Tipe HTF per cycle milik akun aktif pengguna.
	timeframes    repository.AccountPairTimeframeRepository
	accounts      switchAccountReader
	accountStates repository.BrokerAccountStateRepository
	snapshots     SignalSnapshotReader
	signalSetups  SignalSetupReader
	ila3UnderDev  func(ctx context.Context) bool
	promoPairs    PromoPairRestrictionReader
	launchAt      func(ctx context.Context) (time.Time, bool)
}

// NewTradingService membuat service tampilan trading.
func NewTradingService(
	users UserRepository,
	signals SignalLister,
	positions PositionLister,
	userSignal UserSignalReader,
) *TradingServiceBuilder {
	return &TradingServiceBuilder{tradingService{
		users:      users,
		signals:    signals,
		positions:  positions,
		userSignal: userSignal,
		clock:      func() time.Time { return time.Now().UTC() },
	}}
}

// TradingServiceBuilder merangkai layanan tampilan trading.
//
// Mengembalikan struct (bukan interface) supaya pemanggil bisa memasang
// tambahan seperti jurnal sebelum layanan dipakai. Tanpa ini, jurnal harus
// menjadi parameter wajib konstruktor dan setiap pemanggil lama ikut berubah.
type TradingServiceBuilder struct {
	tradingService
}

// WithJournal memasang pembaca jurnal beserta pembaca rincian sinyal.
func (b *TradingServiceBuilder) WithJournal(journal JournalRepositoryReader, detail SignalDetailReader) *TradingServiceBuilder {
	b.journal = journal
	b.signalDetail = detail
	return b
}

// WithTimeframeFilter memasang pembaca filter cycle per akun agar radar &
// daftar sinyal hanya menampilkan setup yang sesuai filter Bias & Tipe HTF.
func (b *TradingServiceBuilder) WithTimeframeFilter(
	timeframes repository.AccountPairTimeframeRepository,
	accounts switchAccountReader,
) *TradingServiceBuilder {
	b.timeframes = timeframes
	b.accounts = accounts
	return b
}

// WithAccountStates memasang pembaca telemetri mata uang akun broker agar
// posisi lama dan ringkasan jurnal mewarisi mata uang akunnya secara akurat.
// WithAccountStates memasang pembaca state akun broker untuk melengkapi mata uang posisi lama.
func (b *TradingServiceBuilder) WithAccountStates(states repository.BrokerAccountStateRepository) *TradingServiceBuilder {
	b.accountStates = states
	return b
}

// WithSignalSnapshots memasang pembaca arsip potongan candle historis per setup sinyal.
func (b *TradingServiceBuilder) WithSignalSnapshots(snapshots SignalSnapshotReader) *TradingServiceBuilder {
	b.snapshots = snapshots
	return b
}

// WithSignalSetups memasang pembaca tabel setup terpisah ILA 2.0 & ILA 3.0.
func (b *TradingServiceBuilder) WithSignalSetups(setups SignalSetupReader) *TradingServiceBuilder {
	b.signalSetups = setups
	return b
}

// WithILA3UnderDev memasang pembaca flag global ILA3_UNDER_DEVELOPMENT agar
// sinyal & radar ILA 3.0 tidak bocor saat mode pengembangan aktif.
func (b *TradingServiceBuilder) WithILA3UnderDev(fn func(ctx context.Context) bool) *TradingServiceBuilder {
	b.ila3UnderDev = fn
	return b
}

// WithPromoPairRestriction memasang penyaring pair promo pada daftar sinyal & radar.
func (b *TradingServiceBuilder) WithPromoPairRestriction(reader PromoPairRestrictionReader) *TradingServiceBuilder {
	b.promoPairs = reader
	return b
}

// WithLaunchAt memasang pembaca jadwal peluncuran resmi agar pendaftar
// pre_register hanya melihat riwayat sinyal sejak waktu peluncuran.
func (b *TradingServiceBuilder) WithLaunchAt(fn func(ctx context.Context) (time.Time, bool)) *TradingServiceBuilder {
	b.launchAt = fn
	return b
}

// userSignalHistoryCutoff menentukan batas bawah riwayat sinyal non-radar untuk user.
// Admin dikecualikan agar tetap melihat riwayat penuh sesuai retensi; user baru
// mulai bersih dari waktu daftar, sedangkan pendaftar pre_register mulai bersih
// dari jadwal peluncuran resmi (max(CreatedAt, LaunchAt)).
func (s *tradingService) userSignalHistoryCutoff(ctx context.Context, user *model.User) time.Time {
	if user == nil {
		return time.Time{}
	}
	if user.Role == "admin" || user.Role == "superadmin" {
		return time.Time{}
	}
	cutoff := user.CreatedAt
	if strings.EqualFold(strings.TrimSpace(user.RegistrationSource), model.RegistrationSourcePreRegister) && s.launchAt != nil {
		if launchAt, ok := s.launchAt(ctx); ok && launchAt.After(cutoff) {
			cutoff = launchAt
		}
	}
	return cutoff
}

func (s *tradingService) canAccessILA3(ctx context.Context, user *model.User, now time.Time) bool {
	if user == nil {
		return false
	}
	tier := effectiveTier(user, now)
	if s.ila3UnderDev != nil && s.ila3UnderDev(ctx) {
		return model.UserCanBypassILA3UnderDev(user.Role, user.ILA3BetaAllowed)
	}
	if user.Role == "admin" || user.Role == "superadmin" {
		return true
	}
	return model.TierAllowsILA3(tier)
}

func (s *tradingService) SignalCandleSnapshot(ctx context.Context, userID, signalID string) (*dto.SignalCandleSnapshotResponse, error) {
	signalID = strings.TrimSpace(signalID)
	if signalID == "" || s.snapshots == nil {
		return &dto.SignalCandleSnapshotResponse{Available: false}, nil
	}
	var canonicalID string
	if s.signalDetail != nil {
		if sig, err := s.signalDetail.FindSignal(ctx, signalID); err == nil && sig != nil {
			if sig.StrategyVersion == "ila-3.0" && s.users != nil && strings.TrimSpace(userID) != "" {
				user, uErr := s.users.FindByID(ctx, userID)
				if uErr != nil {
					return nil, uErr
				}
				if !s.canAccessILA3(ctx, user, s.clock()) {
					return &dto.SignalCandleSnapshotResponse{Available: false}, nil
				}
			}
			canonicalID = strings.TrimSpace(sig.SetupCanonicalID)
		}
	}
	rec, err := s.snapshots.FindBySignalOrCanonical(ctx, signalID, canonicalID)
	if err != nil {
		return nil, err
	}
	if rec == nil || len(rec.PayloadGzip) == 0 {
		return &dto.SignalCandleSnapshotResponse{Available: false}, nil
	}
	htf, ltf, err := snapshot.DecodeGzip(rec.PayloadGzip)
	if err != nil {
		return nil, err
	}
	return &dto.SignalCandleSnapshotResponse{
		Available:     true,
		SignalID:      rec.SignalID,
		Symbol:        rec.Symbol,
		FeedSource:    rec.FeedSource,
		HTF:           rec.HTF,
		LTF:           rec.LTF,
		OutcomeStatus: rec.OutcomeStatus,
		EntryAt:       rec.EntryAt,
		ClosedAt:      rec.ClosedAt,
		HTFCandles:    htf,
		LTFCandles:    ltf,
	}, nil
}

// Build menyerahkan layanan sebagai antarmuka yang dipakai handler.
func (b *TradingServiceBuilder) Build() TradingService {
	return &b.tradingService
}

// Signals mengembalikan sinyal untuk user, sudah memperhitungkan delay tier.
func (s *tradingService) Signals(ctx context.Context, userID string, limit int) ([]dto.SignalResponse, error) {
	return s.SignalsFiltered(ctx, userID, SignalsQuery{Limit: limit})
}

// SignalsFiltered mengembalikan daftar sinyal dengan dukungan filter opsional
// per pair, feed, strategi, timeframe, serta kontrol penyertaan baris radar.
func (s *tradingService) SignalsFiltered(ctx context.Context, userID string, query SignalsQuery) ([]dto.SignalResponse, error) {
	user, err := s.users.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}

	limit := query.Limit
	if limit <= 0 {
		limit = DefaultSignalLimit
	}
	if limit > MaxSignalLimit {
		limit = MaxSignalLimit
	}

	now := s.clock()
	tier := effectiveTier(user, now)
	canViewILA3 := s.canAccessILA3(ctx, user, now)
	var promoRestriction *model.PromoPairRestriction
	if s.promoPairs != nil && !promoPairBypassed(user.Role, tier) {
		if res, pErr := s.promoPairs.ActivePromoPairRestriction(ctx, userID, now); pErr == nil && res != nil && len(res.Rules) > 0 {
			promoRestriction = res
		}
	}

	filter := repository.SignalListFilter{
		Symbol:     strings.ToUpper(strings.TrimSpace(query.Symbol)),
		FeedSource: strings.ToUpper(strings.TrimSpace(query.FeedSource)),
		Strategy:   strings.TrimSpace(query.Strategy),
		Htf:        strings.TrimSpace(query.Htf),
		Ltf:        strings.TrimSpace(query.Ltf),
	}
	includeRadar := query.IncludeRadar == nil || *query.IncludeRadar

	// Ambil jendela lebih lebar agar sinyal yang masih ditunda tetap terhitung
	// pada retensi riwayat tier tersebut, dan duplikat penerbitan ulang tidak
	// menghabiskan jatah limit setup unik.
	since := now.Add(-signalRetention(tier))
	cutoff := s.userSignalHistoryCutoff(ctx, user)
	if !cutoff.IsZero() && cutoff.After(since) {
		since = cutoff
	}
	fetchLimit := limit * 3
	if fetchLimit > 300 {
		fetchLimit = 300
	}

	var rows []model.Signal
	if !filter.IsEmpty() {
		if fl, ok := s.signals.(filteredSignalLister); ok {
			rows, err = fl.ListForUserFiltered(ctx, userID, since, fetchLimit, filter)
		} else {
			raw, listErr := s.signals.ListForUser(ctx, userID, since, fetchLimit)
			err = listErr
			if err == nil {
				rows = filterSignalsInMemory(raw, filter)
			}
		}
	} else {
		rows, err = s.signals.ListForUser(ctx, userID, since, fetchLimit)
	}
	if err != nil {
		return nil, err
	}

	// Baris radar diambil terpisah dan ditaruh paling depan bila includeRadar aktif.
	// Pada query riwayat per-cycle (include_radar=false), query radar dilewati
	// sepenuhnya agar beban DB & ukuran payload jauh lebih ringan.
	var radar []model.Signal
	if includeRadar {
		radar, err = s.signals.ListRadarForUser(ctx, userID, DefaultRadarLimit)
		if err != nil {
			return nil, err
		}
		if !filter.IsEmpty() {
			radar = filterSignalsInMemory(radar, filter)
		}
	}
	seenSignalID := make(map[string]struct{}, len(radar)+len(rows))
	gabungan := make([]model.Signal, 0, len(radar)+len(rows))
	for i := range radar {
		id := radar[i].SignalID
		if id != "" {
			if _, dup := seenSignalID[id]; dup {
				continue
			}
			seenSignalID[id] = struct{}{}
		}
		gabungan = append(gabungan, radar[i])
	}
	for i := range rows {
		id := rows[i].SignalID
		if id != "" {
			if _, dup := seenSignalID[id]; dup {
				continue
			}
			seenSignalID[id] = struct{}{}
		}
		gabungan = append(gabungan, rows[i])
	}
	rows = gabungan

	var batchSignals map[string]model.UserSignal
	var execAccountsBySignal map[string][]string
	if len(rows) > 0 {
		ids := make([]string, len(rows))
		for i := range rows {
			ids[i] = rows[i].SignalID
		}
		if batchReader, ok := s.userSignal.(batchUserSignalReader); ok {
			if loaded, batchErr := batchReader.FindUserSignals(ctx, userID, ids); batchErr == nil {
				batchSignals = loaded
			}
		}
		if execReader, ok := s.userSignal.(executedAccountsBatchReader); ok {
			if loaded, execErr := execReader.ListExecutedAccountsBySignals(ctx, userID, ids); execErr == nil {
				execAccountsBySignal = loaded
			}
		}
	}

	var posBySignalID map[string]model.Position
	var posByID map[string]model.Position
	posAccountsBySignal := make(map[string][]string)
	if s.positions != nil && len(rows) > 0 {
		if userPositions, posErr := s.positions.ListByUser(ctx, userID, DefaultPositionLimit*2); posErr == nil && len(userPositions) > 0 {
			posBySignalID = make(map[string]model.Position, len(userPositions))
			posByID = make(map[string]model.Position, len(userPositions))
			for i := range userPositions {
				p := userPositions[i]
				if p.ID != "" {
					posByID[p.ID] = p
				}
				if p.SourceSignalID != "" {
					if _, exists := posBySignalID[p.SourceSignalID]; !exists {
						posBySignalID[p.SourceSignalID] = p
					}
					if p.BrokerAccountID != "" {
						posAccountsBySignal[p.SourceSignalID] = append(posAccountsBySignal[p.SourceSignalID], p.BrokerAccountID)
					}
				}
			}
		}
	}

	cycleFilters := s.loadActiveCycleFilters(ctx, userID)

	var accountCurrencies map[string]string
	out := make([]dto.SignalResponse, 0, len(rows))
	for i := range rows {
		signal := &rows[i]
		if !cutoff.IsZero() && !isRadarSignalRow(signal) && signal.PublishedAt.Before(cutoff) {
			continue
		}
		if promoRestriction != nil && !promoRestriction.Matches(signal.Symbol, signal.FeedSource) {
			continue
		}

		// Sinyal Free baru terlihat setelah jeda; yang TTL-nya habis sebelum
		// jeda selesai tidak ditampilkan sama sekali.
		// Pengecualian: status pemantauan radar (WAIT_*) dikecualikan dari jeda
		// agar dashboard radar tetap bergerak real-time untuk seluruh pengguna.
		delayed := false
		if FreeTierDelay > 0 && tier == "free" && !model.IsWaitingSignalStatus(signal.Status) {
			visibleAt := signal.PublishedAt.Add(FreeTierDelay)
			if now.Before(visibleAt) {
				continue
			}
			if !now.Before(signal.ExpiresAt) {
				continue
			}
			delayed = true
		}

		var us *model.UserSignal
		if batchSignals != nil {
			if item, found := batchSignals[signal.SignalID]; found {
				us = &item
			}
		} else if s.userSignal != nil {
			if single, usErr := s.userSignal.FindUserSignal(ctx, userID, signal.SignalID); usErr == nil {
				us = single
			}
		}

		var matchedPos *model.Position
		if posBySignalID != nil {
			if p, ok := posBySignalID[signal.SignalID]; ok {
				matchedPos = &p
			}
		}
		if matchedPos == nil && us != nil && us.PositionID != "" && posByID != nil {
			if p, ok := posByID[us.PositionID]; ok {
				matchedPos = &p
			}
		}

		if matchedPos == nil && signal.StrategyVersion == "ila-3.0" && !canViewILA3 {
			continue
		}

		// Filter Bias & Tipe HTF per cycle: setup yang tidak cocok disembunyikan
		// total dari radar & daftar sinyal. Sinyal yang sudah menjadi posisi
		// tereksekusi tetap dipertahankan agar riwayat trade tidak hilang.
		if matchedPos == nil && !matchesActiveCycleFilters(cycleFilters, signal) {
			continue
		}

		view := dto.SignalResponse{
			SignalID:        signal.SignalID,
			Symbol:          signal.Symbol,
			StrategyVersion: signal.StrategyVersion,
			EngineVersion:   signal.EngineVersion,
			Htf:             signal.Htf,
			Ltf:             signal.Ltf,
			FeedSource:      signal.FeedSource,
			Direction:       signal.Direction,
			EntryPrice:      signal.EntryPrice,
			StopLoss:        signal.StopLoss,
			TakeProfit:      signal.TakeProfit,
			RiskReward:      signal.RiskReward,
			Status:          signal.Status,
			Summary:         signal.Summary,
			NextAction:      signal.NextAction,
			QuarterInfo:     signal.QuarterInfo,
			SSMTResult:      signal.SSMTResult,
			PublishedAt:     waktuTerjadi(signal),
			UpdatedAt:       signal.UpdatedAt,
			ExpiresAt:       signal.ExpiresAt,
			IsWatched:       isSignalWatched(cycleFilters, signal),
			Delayed:         delayed,
		}

		view.HtfSweep = parseHtfSweep(signal.HtfSweepJSON)
		view.Cisd = parseCISD(signal.CisdJSON)

		allEligibleIDs := eligibleAccountsForSignal(cycleFilters, signal)
		executedSet := make(map[string]bool)
		var executedList []string
		addExecuted := func(accountID string) {
			if accountID == "" || executedSet[accountID] {
				return
			}
			executedSet[accountID] = true
			executedList = append(executedList, accountID)
		}
		for _, accID := range posAccountsBySignal[signal.SignalID] {
			addExecuted(accID)
		}
		for _, accID := range execAccountsBySignal[signal.SignalID] {
			addExecuted(accID)
		}
		if us != nil && us.Status == model.SignalStatusConsumed && us.BrokerAccountID != "" {
			addExecuted(us.BrokerAccountID)
		}

		eligibleIDs := make([]string, 0, len(allEligibleIDs))
		for _, accID := range allEligibleIDs {
			if !executedSet[accID] {
				eligibleIDs = append(eligibleIDs, accID)
			}
		}
		if len(eligibleIDs) > 0 {
			view.EligibleAccountIDs = eligibleIDs
		}
		if len(executedList) > 0 {
			view.ExecutedAccountIDs = executedList
		}
		signalActive := (signal.Status == model.SignalStatusReadyToEntry ||
			signal.Status == model.SignalStatusOpportunity) &&
			now.Before(signal.ExpiresAt)
		if us != nil {
			view.RejectReason = us.RejectReason
			// Konfirmasi hanya bermakna bila user belum memutuskan apa pun dan sinyal induk masih aktif.
			if us.Status == model.SignalStatusReadyToEntry {
				if signal.Status == model.SignalStatusReadyToEntry && now.Before(signal.ExpiresAt) {
					view.Status = model.SignalStatusReadyToEntry
					view.CanConfirm = len(allEligibleIDs) == 0 || len(eligibleIDs) > 0
				}
			} else if us.Status == model.SignalStatusOpportunity {
				if signalActive {
					view.Status = model.SignalStatusOpportunity
				}
			} else if us.Status == model.SignalStatusRejected {
				// Pagar otomatis (kuota harian / posisi terbuka) tetap membuka
				// tombol eksekusi manual selama sinyal belum kedaluwarsa. Jika user
				// punya akun aktif lain yang memantau sinyal ini, tombol juga tetap
				// dibuka agar user bisa memilih akun sehat untuk eksekusi manual.
				hasOtherEligible := hasOtherEligibleAccount(eligibleIDs, us.BrokerAccountID)
				view.CanConfirm = signal.Status == model.SignalStatusReadyToEntry &&
					now.Before(signal.ExpiresAt) &&
					(runner.OverrideKuotaManual(runner.RejectReason(us.RejectReason)) || hasOtherEligible)
			} else if us.Status == model.SignalStatusConsumed {
				// Bila user punya akun eligible lain yang belum mengeksekusi sinyal
				// ini dan sinyal masih hidup, tetap buka eksekusi untuk sisa akun.
				if len(eligibleIDs) > 0 && signal.Status == model.SignalStatusReadyToEntry && now.Before(signal.ExpiresAt) {
					view.Status = model.SignalStatusReadyToEntry
					view.CanConfirm = true
				} else {
					view.Status = model.SignalStatusConsumed
				}
			}
		} else if !delayed &&
			tier != "free" &&
			!isRadarSignalRow(signal) &&
			signal.Status == model.SignalStatusReadyToEntry &&
			now.Before(signal.ExpiresAt) &&
			len(eligibleIDs) > 0 {
			view.CanConfirm = true
		}

		// Jika sinyal non-radar masih berstatus aktif di DB tetapi ExpiresAt sudah lewat
		// (mis. sebelum sweep ExpireStaleSignals berjalan), paksa status EXPIRED agar
		// klien tidak menampilkan banner "Siap Entry" yang sudah kedaluwarsa.
		if !isRadarSignalRow(signal) &&
			(view.Status == model.SignalStatusReadyToEntry || view.Status == model.SignalStatusOpportunity) &&
			!now.Before(signal.ExpiresAt) {
			view.Status = model.SignalStatusExpired
			view.CanConfirm = false
		}

		if !isRadarSignalRow(signal) {
			applySignalEvaluation(&view, signal, us)
			applySignalPosition(&view, matchedPos)
			if matchedPos != nil && view.PositionCurrency == "" {
				if accountCurrencies == nil {
					accountCurrencies = s.accountCurrencyMap(ctx, userID)
				}
				if c := accountCurrencies[matchedPos.BrokerAccountID]; c != "" {
					view.PositionCurrency = c
				}
			}
		}

		out = append(out, view)
	}
	deduped := dedupeSignalViews(out, now, limit)
	if tier == "free" {
		applyFreeSignalDailyLock(deduped, FreeMaxDailySignalsPerCycle)
	}
	return deduped, nil
}

type activeCycleFilter struct {
	brokerAccountID string
	biasFilter      string
	htfTypeFilter   string
	hasRealAccount  bool
}

func cycleFilterKey(symbol, strategy, htf, ltf string) string {
	return strings.ToUpper(strings.TrimSpace(symbol)) + "|" +
		strings.TrimSpace(strategy) + "|" +
		repository.CanonTimeframe(htf) + "|" +
		repository.CanonTimeframe(ltf)
}

func (s *tradingService) loadActiveCycleFilters(ctx context.Context, userID string) map[string][]activeCycleFilter {
	if s.timeframes == nil {
		return nil
	}
	rows, err := s.timeframes.ListByUser(ctx, userID)
	if err != nil || len(rows) == 0 {
		return nil
	}

	allowedScopes := make(map[string]bool)
	if s.accounts != nil {
		accounts, accErr := s.accounts.ListByUser(ctx, userID)
		if accErr != nil {
			return nil
		}
		if len(accounts) == 0 {
			allowedScopes[model.UserWatchScopeID(userID)] = true
		} else {
			for _, acc := range accounts {
				if acc.IsActive && !acc.IsFrozen {
					allowedScopes[acc.ID] = true
				}
			}
		}
	}

	userWatchScope := model.UserWatchScopeID(userID)
	out := make(map[string][]activeCycleFilter)
	for _, row := range rows {
		if !row.IsWatch {
			continue
		}
		if len(allowedScopes) > 0 && !allowedScopes[row.BrokerAccountID] {
			continue
		}
		if s.accounts != nil && len(allowedScopes) == 0 {
			continue
		}
		key := cycleFilterKey(row.Symbol, row.Strategy, row.Htf, row.Ltf)
		out[key] = append(out[key], activeCycleFilter{
			brokerAccountID: row.BrokerAccountID,
			biasFilter:      row.BiasFilter,
			htfTypeFilter:   row.HTFTypeFilter,
			hasRealAccount:  row.BrokerAccountID != "" && row.BrokerAccountID != userWatchScope,
		})
	}
	return out
}

func isSignalWatched(filters map[string][]activeCycleFilter, signal *model.Signal) bool {
	if len(filters) == 0 || signal == nil || signal.Htf == "" || signal.Ltf == "" {
		return false
	}
	list := filters[cycleFilterKey(signal.Symbol, signal.StrategyVersion, signal.Htf, signal.Ltf)]
	for _, f := range list {
		if model.MatchesCycleFilter(f.biasFilter, f.htfTypeFilter, signal.Direction, signal.HtfSweepJSON) {
			return true
		}
	}
	return false
}

func eligibleAccountsForSignal(filters map[string][]activeCycleFilter, signal *model.Signal) []string {
	if len(filters) == 0 || signal == nil || signal.Htf == "" || signal.Ltf == "" {
		return nil
	}
	list := filters[cycleFilterKey(signal.Symbol, signal.StrategyVersion, signal.Htf, signal.Ltf)]
	var out []string
	seen := make(map[string]bool)
	for _, f := range list {
		if f.hasRealAccount && f.brokerAccountID != "" && !seen[f.brokerAccountID] &&
			model.MatchesCycleFilter(f.biasFilter, f.htfTypeFilter, signal.Direction, signal.HtfSweepJSON) {
			seen[f.brokerAccountID] = true
			out = append(out, f.brokerAccountID)
		}
	}
	return out
}

func hasOtherEligibleAccount(eligibleIDs []string, rejectedAccountID string) bool {
	if len(eligibleIDs) == 0 {
		return false
	}
	for _, id := range eligibleIDs {
		if id != "" && id != rejectedAccountID {
			return true
		}
	}
	return false
}

func hasActiveAccountForSignal(filters map[string][]activeCycleFilter, signal *model.Signal) bool {
	return len(eligibleAccountsForSignal(filters, signal)) > 0
}

func matchesActiveCycleFilters(filters map[string][]activeCycleFilter, signal *model.Signal) bool {
	if len(filters) == 0 || signal == nil || signal.Htf == "" || signal.Ltf == "" {
		return true
	}
	list := filters[cycleFilterKey(signal.Symbol, signal.StrategyVersion, signal.Htf, signal.Ltf)]
	if len(list) == 0 {
		return true
	}
	for _, f := range list {
		if model.MatchesCycleFilter(f.biasFilter, f.htfTypeFilter, signal.Direction, signal.HtfSweepJSON) {
			return true
		}
	}
	return false
}

// Positions mengembalikan posisi user, terbaru lebih dulu.
func (s *tradingService) Positions(ctx context.Context, userID string, limit int) ([]dto.PositionResponse, error) {
	if limit <= 0 || limit > DefaultPositionLimit {
		limit = DefaultPositionLimit
	}

	rows, err := s.positions.ListByUser(ctx, userID, limit)
	if err != nil {
		return nil, err
	}

	sources, err := s.positionSources(ctx, rows)
	if err != nil {
		return nil, err
	}
	currencies := s.accountCurrencyMap(ctx, userID)
	return jurnalPositionsResponse(rows, sources, currencies), nil
}

func (s *tradingService) accountCurrencyMap(ctx context.Context, userID string) map[string]string {
	out := make(map[string]string)
	if s.accountStates == nil {
		return out
	}
	states, err := s.accountStates.ListByUser(ctx, userID)
	if err != nil {
		return out
	}
	for _, st := range states {
		if c := strings.ToUpper(strings.TrimSpace(st.Currency)); c != "" {
			out[st.BrokerAccountID] = c
		}
	}
	return out
}

func (s *tradingService) positionSources(ctx context.Context, rows []model.Position) (map[string]model.Signal, error) {
	reader, ok := s.signals.(positionSourceReader)
	if !ok {
		return nil, nil
	}
	ids := make([]string, 0, len(rows))
	seen := make(map[string]bool)
	for _, pos := range rows {
		if pos.SourceSignalID != "" && !seen[pos.SourceSignalID] {
			ids = append(ids, pos.SourceSignalID)
			seen[pos.SourceSignalID] = true
		}
	}
	if len(ids) == 0 {
		return nil, nil
	}
	return reader.FindPositionSources(ctx, ids)
}

// waktuTerjadi memilih waktu yang mewakili "kapan ini terjadi" untuk sebuah sinyal.
//
// Sinyal biasa diterbitkan sekali, sehingga `published_at` sudah benar. Baris
// radar berbeda: identitasnya tetap per slot, jadi `published_at` membeku sejak
// slot itu lahir sementara isinya terus diperbarui. Memakai `published_at` di
// sana membuat dashboard menampilkan tanggal yang jauh lampau (pernah sampai
// selisih lebih dari tiga hari) padahal radar baru saja bergerak.
func waktuTerjadi(signal *model.Signal) time.Time {
	if strings.HasPrefix(signal.SignalID, "status-") && signal.UpdatedAt.After(signal.PublishedAt) {
		return signal.UpdatedAt
	}
	return signal.PublishedAt
}

// filterSignalsInMemory menyaring baris sinyal di memori untuk fallback
// saat implementasi SignalLister belum mendukung filter SQL atau untuk baris radar.
func filterSignalsInMemory(rows []model.Signal, f repository.SignalListFilter) []model.Signal {
	if len(rows) == 0 || f.IsEmpty() {
		return rows
	}
	canonHtf := repository.CanonTimeframe(f.Htf)
	canonLtf := repository.CanonTimeframe(f.Ltf)
	out := make([]model.Signal, 0, len(rows))
	for i := range rows {
		s := rows[i]
		if f.Symbol != "" && !strings.EqualFold(strings.TrimSpace(s.Symbol), f.Symbol) {
			continue
		}
		if f.Strategy != "" && strings.TrimSpace(s.StrategyVersion) != f.Strategy {
			continue
		}
		if canonHtf != "" && repository.CanonTimeframe(s.Htf) != canonHtf {
			continue
		}
		if canonLtf != "" && repository.CanonTimeframe(s.Ltf) != canonLtf {
			continue
		}
		if f.FeedSource != "" {
			sf := strings.ToUpper(strings.TrimSpace(s.FeedSource))
			if sf != "" && sf != f.FeedSource {
				continue
			}
		}
		out = append(out, s)
	}
	return out
}

// signalRetention mengembalikan rentang riwayat sinyal per tier.
func signalRetention(tier string) time.Duration {
	switch tier {
	case "plus", "ultimate", "pioneer":
		return 365 * 24 * time.Hour
	case "basic":
		return 90 * 24 * time.Hour
	default:
		return 7 * 24 * time.Hour
	}
}

// pnlKnown menandai apakah hasil posisi benar-benar terbaca dari broker.
// Posisi yang sudah ditutup tanpa exit price berarti broker tidak melaporkan
// hasilnya; angka 0 pada kondisi itu bukan keuntungan maupun kerugian.
func pnlKnown(pos *model.Position) bool {
	if pos.Status == model.PositionStatusOpen {
		return false
	}
	return pos.ExitPrice != 0 || pos.ProfitLoss != 0
}
