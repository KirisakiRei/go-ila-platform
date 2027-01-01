package runner

import (
	"context"
	"math"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/broker/symmatch"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/snapshot"
)

// MonitorInterval adalah jeda pemeriksaan posisi yang masih hidup.
// Cukup rapat untuk PnL yang terasa real-time, cukup longgar untuk VPS 1 GB.
const MonitorInterval = 20 * time.Second

// FastMonitorInterval adalah jeda lebih cepat ketika ada posisi terbuka dengan
// proteksi Break Even atau Partial Close yang masih menunggu trigger R.
const FastMonitorInterval = 8 * time.Second

// DefaultMonitorConcurrency membatasi jumlah akun broker yang dipantau bersamaan.
const DefaultMonitorConcurrency = 8

// DefaultMonitorAccountTimeout menjaga satu akun broker yang lambat/macet tidak
// pernah menunda pemantauan dan trigger Auto BE / Partial Close akun lain.
const DefaultMonitorAccountTimeout = 10 * time.Second

// NextMonitorInterval mengembalikan jeda polling monitor berikutnya secara
// adaptif: cepat saat ada proteksi pending, normal saat tidak ada.
func (s *Service) NextMonitorInterval() time.Duration {
	if s.hasPendingProtection.Load() {
		return FastMonitorInterval
	}
	return MonitorInterval
}

// ApplyClose mencatat penutupan posisi beserta notifikasi ke user.
// Diekspor agar perilaku ini bisa diuji tanpa broker sungguhan.
func (s *Service) ApplyClose(ctx context.Context, pos *model.Position, closeStatus string, exitPrice, profit float64) {
	s.applyClose(ctx, pos, broker.ClosedPosition{
		Ticket:    pos.TicketNumber,
		Reason:    closeReasonFromStatus(closeStatus),
		ExitPrice: exitPrice,
		Profit:    profit,
		ClosedAt:  s.opts.Clock().Unix(),
	})
}

// SetClock mengganti sumber waktu, dipakai saat pengujian.
func (s *Service) SetClock(clock func() time.Time) {
	if clock != nil {
		s.opts.Clock = clock
	}
}

// reportStaleClaims mencatat klaim eksekusi yang tertinggal karena proses
// berhenti sebelum order terkirim. Klaim ini sengaja TIDAK diubah di sini:
// mengambil alih dilakukan saat sinyal yang sama datang lagi, agar tidak ada
// order ganda bila ternyata order lama ternyata berhasil.
func (s *Service) reportStaleClaims(ctx context.Context) {
	rows, err := s.store.ListStaleExecutions(ctx, s.opts.Clock().Add(-ClaimStaleAfter))
	if err != nil {
		s.logger.Error("rekonsiliasi: gagal membaca klaim tertinggal", "error", err.Error())
		return
	}
	for _, row := range rows {
		s.logger.Warn("klaim eksekusi tertinggal",
			"signal_id", row.SignalID,
			"account_id", row.BrokerAccountID,
			"claimed_at", row.CreatedAt.Format(time.RFC3339))
	}
}

// closeReasonFromStatus menerjemahkan status akhir posisi ke alasan broker.
func closeReasonFromStatus(status string) broker.CloseReason {
	switch status {
	case model.PositionStatusClosedTP:
		return broker.CloseReasonTP
	case model.PositionStatusClosedSL:
		return broker.CloseReasonSL
	default:
		return broker.CloseReasonManual
	}
}

// MonitorPositions memeriksa posisi yang masih OPEN lalu menutup yang sudah
// tidak ada di broker.
//
// Runner tidak menutup posisi berdasarkan feed lokal: status tutup selalu
// berasal dari laporan broker (plans/05 §10).
func (s *Service) MonitorPositions(ctx context.Context) {
	s.reconcileExpiredConnectorCommands(ctx)

	positions, err := s.store.ListOpenPositions(ctx)
	if err != nil {
		s.logger.Error("gagal membaca posisi terbuka", "error", err.Error())
		return
	}
	if len(positions) == 0 {
		s.hasPendingProtection.Store(false)
		return
	}

	// Kelompokkan per akun broker agar posisi dalam akun yang sama tetap
	// diproses berurutan (tidak memukul API broker akun yang sama secara ganda),
	// sementara antar akun diproses paralel dalam worker pool terbatas.
	byAccount := make(map[string][]*model.Position)
	accountOrder := make([]string, 0)
	for i := range positions {
		accID := positions[i].BrokerAccountID
		if _, exists := byAccount[accID]; !exists {
			accountOrder = append(accountOrder, accID)
		}
		byAccount[accID] = append(byAccount[accID], &positions[i])
	}

	accTimeout := s.opts.MonitorAccountTimeout
	if accTimeout <= 0 {
		accTimeout = DefaultMonitorAccountTimeout
	}

	syncAccount := func(accPositions []*model.Position) bool {
		accCtx, cancel := context.WithTimeout(ctx, accTimeout)
		defer cancel()
		pending := false
		for _, pos := range accPositions {
			if accCtx.Err() != nil {
				break
			}
			if s.syncPosition(accCtx, pos) {
				pending = true
			}
		}
		return pending
	}

	if len(accountOrder) == 1 {
		s.hasPendingProtection.Store(syncAccount(byAccount[accountOrder[0]]))
		return
	}

	workers := s.opts.MonitorConcurrency
	if workers <= 0 {
		workers = DefaultMonitorConcurrency
	}
	if workers > len(accountOrder) {
		workers = len(accountOrder)
	}

	sem := make(chan struct{}, workers)
	var wg sync.WaitGroup
	var hasPending atomic.Bool

	for _, accID := range accountOrder {
		if ctx.Err() != nil {
			break
		}
		select {
		case sem <- struct{}{}:
		case <-ctx.Done():
			goto waitDone
		}
		accPositions := byAccount[accID]
		wg.Add(1)
		go func(list []*model.Position) {
			defer func() {
				<-sem
				wg.Done()
			}()
			if syncAccount(list) {
				hasPending.Store(true)
			}
		}(accPositions)
	}

waitDone:
	wg.Wait()
	s.hasPendingProtection.Store(hasPending.Load())
}

// MonitorDryRunPositions menilai penutupan posisi simulasi (IsDryRun=true)
// terhadap candle pasar yang sudah tutup.
//
// Sengaja dijalankan terpisah dari MonitorPositions agar pemanggilan feed candle
// tidak pernah menunda pemantauan posisi nyata di broker. Posisi nyata
// (IsDryRun=false) sama sekali tidak disentuh oleh fungsi ini.
func (s *Service) MonitorDryRunPositions(ctx context.Context) {
	if s.opts.CandleFetcher == nil {
		return
	}

	positions, err := s.store.ListOpenPositions(ctx)
	if err != nil {
		s.logger.Warn("simulasi: gagal membaca posisi terbuka", "error", err.Error())
		return
	}

	type dryFeedKey struct {
		symbol    string
		feed      string
		timeframe string
	}
	groups := make(map[dryFeedKey][]*model.Position)
	var keys []dryFeedKey

	for i := range positions {
		pos := &positions[i]
		if !pos.IsDryRun {
			continue
		}
		tf := "M5"
		feed := ""
		if pos.SourceSignalID != "" {
			if sig, sigErr := s.store.FindSignal(ctx, pos.SourceSignalID); sigErr == nil && sig != nil {
				if strings.TrimSpace(sig.Ltf) != "" {
					tf = strings.TrimSpace(sig.Ltf)
				}
				feed = sig.FeedSource
			}
		}
		k := dryFeedKey{symbol: pos.Symbol, feed: feed, timeframe: tf}
		if _, exists := groups[k]; !exists {
			keys = append(keys, k)
		}
		groups[k] = append(groups[k], pos)
	}

	if len(keys) == 0 {
		return
	}

	now := s.opts.Clock().UTC()
	for _, k := range keys {
		if ctx.Err() != nil {
			return
		}
		seconds := evalCandleSeconds(k.timeframe)
		if seconds <= 0 {
			seconds = 300
		}
		fetchCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		candles, fetchErr := s.opts.CandleFetcher(fetchCtx, k.symbol, k.feed, k.timeframe, EvalCandleLimit)
		cancel()
		if fetchErr != nil || len(candles) == 0 {
			s.logger.Warn("simulasi: feed candle belum tersedia",
				"symbol", k.symbol, "timeframe", k.timeframe, "error", errText(fetchErr))
			continue
		}

		sorted := append([]market.Candle(nil), candles...)
		sort.Slice(sorted, func(i, j int) bool { return sorted[i].Time < sorted[j].Time })

		closed := make([]market.Candle, 0, len(sorted))
		for _, c := range sorted {
			if c.Time+seconds <= now.Unix() && c.Low > 0 && c.High >= c.Low {
				closed = append(closed, c)
			}
		}
		if len(closed) == 0 {
			continue
		}

		for _, pos := range groups[k] {
			s.evaluateDryRunPosition(ctx, pos, closed, seconds)
		}
	}
}

func (s *Service) evaluateDryRunPosition(ctx context.Context, pos *model.Position, closed []market.Candle, seconds int64) {
	buy := strings.EqualFold(pos.Direction, "BUY")
	openedUnix := pos.OpenedAt.Unix()

	for _, c := range closed {
		// Hanya nilai candle utuh sesudah posisi dibuka agar ekor sebelum entry
		// pada candle pembuka tidak pernah menutup posisi secara keliru.
		if c.Time < openedUnix {
			continue
		}
		if !s.isCryptoSymbol(pos.Symbol) && !ExpectedOpen(time.Unix(c.Time, 0)) {
			continue
		}

		var hitTP, hitSL bool
		if buy {
			hitTP = pos.TakeProfit > 0 && c.High >= pos.TakeProfit
			hitSL = pos.StopLoss > 0 && c.Low <= pos.StopLoss
		} else {
			hitTP = pos.TakeProfit > 0 && c.Low <= pos.TakeProfit
			hitSL = pos.StopLoss > 0 && c.High >= pos.StopLoss
		}
		if !hitTP && !hitSL {
			continue
		}

		// Aturan konservatif: bila TP dan SL tersentuh pada satu candle yang sama,
		// catat sebagai SL agar simulasi tidak pernah melebih-lebihkan kemenangan.
		reason := broker.CloseReasonTP
		exitPrice := pos.TakeProfit
		if hitSL {
			reason = broker.CloseReasonSL
			exitPrice = pos.StopLoss
		}

		move := exitPrice - pos.OpenPrice
		if !buy {
			move = pos.OpenPrice - exitPrice
		}
		profit := roundTo(move*pos.LotSize*s.valuePerLotRunner(pos.Symbol), 2)

		s.applyClose(ctx, pos, broker.ClosedPosition{
			Ticket:    pos.TicketNumber,
			Reason:    reason,
			ExitPrice: exitPrice,
			Profit:    profit,
			ClosedAt:  c.Time + seconds,
		})
		return
	}
}

// syncPosition menyelaraskan satu posisi lokal dengan keadaan broker.
// Mengembalikan true bila posisi masih hidup dan masih menunggu proteksi BE/Partial.
func (s *Service) syncPosition(ctx context.Context, pos *model.Position) bool {
	// Simulasi tidak punya broker; penutupan simulasi dihitung dari harga.
	if pos.IsDryRun {
		return false
	}

	account, err := s.store.FindBrokerAccount(ctx, pos.BrokerAccountID, pos.UserID)
	if err != nil {
		s.logger.Warn("akun posisi tidak ditemukan",
			"position_id", pos.ID, "account_id", pos.BrokerAccountID)
		return false
	}
	// Akun MT5 dan akun yang sedang dipantau konektor lokal disinkronkan lewat
	// /api/v1/connector/events & /positions/sync agar tidak membocorkan IP cloud.
	if model.IsMetaTraderBrokerType(account.BrokerType) || s.resolveExecutionRoute(ctx, account) == routeConnector {
		return false
	}

	client, err := s.client(ctx, account)
	if err != nil {
		s.markBrokerDown(ctx, account, err)
		return false
	}

	live, err := client.ListPositions(ctx)
	if err != nil {
		s.markBrokerDown(ctx, account, err)
		return false
	}

	for _, item := range live {
		if item.Ticket == pos.TicketNumber {
			return s.evaluateProtection(ctx, account, client, pos, item)
		}
	}

	// Posisi hilang dari broker: ambil alasan tutupnya dari riwayat.
	closed, err := client.ClosedSince(ctx, pos.OpenedAt.Unix()-60)
	if err != nil {
		s.logger.Warn("riwayat penutupan tidak terbaca",
			"position_id", pos.ID, "error", err.Error())
		return false
	}

	// Match-Trader & cTrader mencatat setiap slice partial close sebagai baris
	// terpisah dengan Ticket sama; pisahkan profit slice awal (partial) dan
	// slice terakhir (exit final) sambil tetap menjumlahkan total PnL & R.
	var slices []broker.ClosedPosition
	for _, item := range closed {
		if item.Ticket == pos.TicketNumber {
			slices = append(slices, item)
		}
	}
	if len(slices) > 0 {
		sort.SliceStable(slices, func(i, j int) bool {
			return slices[i].ClosedAt < slices[j].ClosedAt
		})
		last := slices[len(slices)-1]
		agg := last
		if len(slices) >= 2 {
			var partialProfit float64
			for _, slice := range slices[:len(slices)-1] {
				partialProfit = roundTo(partialProfit+slice.Profit, 2)
			}
			agg.Profit = roundTo(partialProfit+last.Profit, 2)
			if pos.PartialClosedAt != nil {
				pos.PartialClosedProfit = &partialProfit
				if pos.PartialClosePrice <= 0 && slices[0].ExitPrice > 0 {
					pos.PartialClosePrice = slices[0].ExitPrice
				}
			}
		}
		s.applyClose(ctx, pos, agg)
		return false
	}

	// Tidak ada di posisi hidup maupun riwayat: catat sebagai ditutup manual
	// tanpa angka. Hasilnya tidak diketahui, jadi tidak boleh dihitung sebagai
	// menang maupun kalah (plans/19 C9).
	s.applyClose(ctx, pos, broker.ClosedPosition{
		Ticket: pos.TicketNumber,
		Reason: broker.CloseReasonOther,
	})
	return false
}

// applyClose menulis hasil akhir posisi dan memperbarui kuota harian.
func (s *Service) applyClose(ctx context.Context, pos *model.Position, closed broker.ClosedPosition) {
	now := s.opts.Clock()

	pos.ExitPrice = closed.ExitPrice
	pos.ProfitLoss = closed.Profit
	pos.Status = mapCloseReason(closed.Reason)
	pos.ClosedAt = &now

	// Broker yang tidak melaporkan exit price berarti hasil tidak diketahui.
	// Tanpa tanda ini, PnL 0 akan terbaca sebagai "impas" di dashboard.
	pnlKnown := closed.ExitPrice != 0 || closed.Profit != 0

	// Risiko dalam UANG, bukan jarak harga.
	//
	// Jarak harga adalah satuan yang berbeda-beda antar pair: 0,00164 pada EURUSD
	// dan 0,00164 pada XAUUSD mewakili nilai uang yang jauh berbeda. Membagi
	// profit (USD) dengan lot x jarak harga menghasilkan angka tanpa satuan yang
	// bisa meledak — satu posisi EURUSD pernah tercatat 192.073,17R.
	//
	// Risiko uang = lot x jarak harga x nilai per 1.0 pergerakan untuk 1 lot.
	// Setelah itu pembilang dan penyebut sama-sama USD, sehingga hasilnya R
	// sesungguhnya.
	// Risiko uang dihitung dari SL dan lot AWAL (sebelum Break Even atau Partial
	// Close) agar OutcomeR tidak menjadi nol saat SL sudah berpindah ke entry.
	initialSL := pos.InitialStopLoss
	if initialSL <= 0 {
		initialSL = pos.StopLoss
	}
	initialLot := pos.InitialLotSize
	if initialLot <= 0 {
		initialLot = pos.LotSize
	}
	if jarak := absDistance(pos.OpenPrice, initialSL); jarak > 0 && pnlKnown {
		cur := strings.ToUpper(strings.TrimSpace(pos.Currency))
		isNonUSD := cur != "" && cur != "USD" && cur != "USDT" && cur != "USDC"
		if isNonUSD && pos.ExitPrice > 0 {
			// Untuk akun non-USD (USC, IDR, EUR, dll.), ProfitLoss memakai mata uang akun
			// sementara valuePerLotRunner berbasis USD. Hitung OutcomeR dari rasio jarak harga
			// (tertimbang partial close) agar R tetap 100% akurat dan independen dari mata uang.
			dir := 1.0
			if strings.EqualFold(pos.Direction, "SELL") {
				dir = -1.0
			}
			if pos.PartialClosedLot > 0 && pos.PartialClosePrice > 0 && initialLot > 0 {
				remLot := initialLot - pos.PartialClosedLot
				if remLot < 0 {
					remLot = 0
				}
				weightedMove := (pos.PartialClosedLot*(pos.PartialClosePrice-pos.OpenPrice)*dir +
					remLot*(pos.ExitPrice-pos.OpenPrice)*dir) / initialLot
				pos.OutcomeR = roundTo(weightedMove/jarak, 2)
			} else {
				pos.OutcomeR = roundTo((pos.ExitPrice-pos.OpenPrice)*dir/jarak, 2)
			}
		} else {
			nilaiPerLot := s.valuePerLotRunner(pos.Symbol)
			risikoUang := initialLot * jarak * nilaiPerLot
			if isNonUSD {
				if rate, ok := symmatch.QuoteToAccountRate("USD", cur, nil); ok && rate > 0 {
					risikoUang *= rate
				}
			}
			if risikoUang > 0 {
				pos.OutcomeR = roundTo(pos.ProfitLoss/risikoUang, 2)
			}
		}
	}

	type atomicPositionCloser interface {
		ClosePositionIfOpen(ctx context.Context, pos *model.Position) (bool, error)
	}
	if atomicCloser, ok := s.store.(atomicPositionCloser); ok {
		closedNow, err := atomicCloser.ClosePositionIfOpen(ctx, pos)
		if err != nil {
			s.logger.Error("gagal menutup posisi",
				"position_id", pos.ID, "error", err.Error())
			return
		}
		if !closedNow {
			s.logger.Info("posisi sudah ditutup oleh proses lain; lewati pencatatan ganda",
				"position_id", pos.ID, "ticket", pos.TicketNumber)
			return
		}
	} else if err := s.store.ClosePosition(ctx, pos); err != nil {
		s.logger.Error("gagal menutup posisi",
			"position_id", pos.ID, "error", err.Error())
		return
	}

	won := pos.ProfitLoss > 0
	day := DayKey(now)

	var account *model.BrokerAccount
	if pos.BrokerAccountID != "" {
		if acc, accErr := s.store.FindBrokerAccount(ctx, pos.BrokerAccountID, pos.UserID); accErr == nil {
			account = acc
		}
	}
	tier := ""
	if user, userErr := s.loadUser(ctx, pos.UserID); userErr == nil && user != nil {
		tier = EffectiveTierWindow(user.Tier, user.TierStartedAt, user.TierExpiresAt, now)
	}
	policy := s.accountPolicy(ctx, account, tier)

	// Hasil yang tidak diketahui tidak dicatat sebagai kalah: mencatatnya
	// akan menghabiskan kuota user tanpa trade yang benar-benar kalah
	// (plans/01 O15).
	if pnlKnown {
		if pos.BrokerAccountID != "" {
			if err := s.store.RecordAccountDailyOutcome(ctx, pos.UserID, pos.BrokerAccountID, day, won); err != nil {
				s.logger.Error("gagal mencatat hasil harian akun", "account_id", pos.BrokerAccountID, "error", err.Error())
			}
		} else if err := s.store.RecordDailyOutcome(ctx, pos.UserID, day, won); err != nil {
			s.logger.Error("gagal mencatat hasil harian", "error", err.Error())
		}
	} else {
		s.logger.Warn("hasil posisi tidak diketahui broker; tidak dihitung ke kuota",
			"position_id", pos.ID, "ticket", pos.TicketNumber)
	}

	daily := &DailyOutcome{
		TotalTrades: 0,
		MaxTrades:   policy.MaxTrades,
	}

	// Sisa kuota dan jumlah win dibaca setelah pencatatan agar evaluasi
	// max_win_stop akurat (mis. 2 win baru mengunci hari).
	winCount := 0
	if pos.BrokerAccountID != "" {
		if summary, err := s.store.GetAccountDailySummary(ctx, pos.BrokerAccountID, day); err == nil && summary != nil {
			daily.TotalTrades = summary.TotalTrades
			winCount = summary.WinCount
		}
	} else if summary, err := s.store.GetDailySummary(ctx, pos.UserID, day); err == nil && summary != nil {
		daily.TotalTrades = summary.TotalTrades
		winCount = summary.WinCount
	}

	// Kunci sisa hari WIB bila jumlah win mencapai max_win_stop akun.
	if winLimit := policy.EffectiveMaxWinStop(); won && winLimit > 0 && winCount >= winLimit {
		var lockErr error
		if pos.BrokerAccountID != "" {
			lockErr = s.store.LockAccountDaily(ctx, pos.UserID, pos.BrokerAccountID, day, string(RejectDailyWin))
		} else {
			lockErr = s.store.LockDaily(ctx, pos.UserID, day, string(RejectDailyWin))
		}
		if lockErr != nil {
			s.logger.Error("gagal mengunci hari akun", "account_id", pos.BrokerAccountID, "error", lockErr.Error())
		} else {
			daily.Locked = true
			daily.LockReason = string(RejectDailyWin)
		}
	}

	s.logger.Info("posisi ditutup",
		"position_id", pos.ID,
		"ticket", pos.TicketNumber,
		"status", pos.Status,
		"pnl", pos.ProfitLoss,
		"outcome_r", pos.OutcomeR)

	s.pub.PublishTelemetry(ctx, pos.BrokerAccountID)

	// Notifikasi tutup posisi wajib dikirim: tanpa ini user tidak tahu hasil
	// trading-nya dan harus membuka dashboard sendiri (plans/19 C1).
	s.pub.PublishPositionClosed(ctx, pos, daily)

	// Rekam/perluas arsip candle HTF+LTF sampai titik penutupan aktual di latar
	// belakang agar tidak menghambat pemantauan posisi lain.
	if s.opts.Snapshots != nil && s.opts.CandleFetcher != nil && pos.SourceSignalID != "" && pos.ClosedAt != nil {
		posCopy := *pos
		closedAtCopy := *pos.ClosedAt
		posCopy.ClosedAt = &closedAtCopy
		go s.recordClosedPositionSnapshot(posCopy)
	}
}

func (s *Service) recordClosedPositionSnapshot(pos model.Position) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	htf := strings.TrimSpace(pos.Htf)
	ltf := strings.TrimSpace(pos.Ltf)
	var feed, canonical string
	if sig, err := s.store.FindSignal(ctx, pos.SourceSignalID); err == nil && sig != nil {
		if htf == "" {
			htf = strings.TrimSpace(sig.Htf)
		}
		if ltf == "" {
			ltf = strings.TrimSpace(sig.Ltf)
		}
		feed = sig.FeedSource
		canonical = sig.SetupCanonicalID
	}
	if err := snapshot.EnsurePositionSnapshot(ctx, s.opts.Snapshots, s.opts.CandleFetcher, snapshot.PositionInput{
		SignalID:         pos.SourceSignalID,
		SetupCanonicalID: canonical,
		Symbol:           pos.Symbol,
		FeedSource:       feed,
		HTF:              htf,
		LTF:              ltf,
		OutcomeStatus:    pos.Status,
		OpenedAt:         pos.OpenedAt,
		ClosedAt:         *pos.ClosedAt,
	}); err != nil && s.logger != nil {
		s.logger.Warn("save closed position candle snapshot", "position_id", pos.ID, "signal_id", pos.SourceSignalID, "error", err)
	}
}

// Reconcile menyelaraskan database dengan broker saat Runner mulai.
//
// Langkah 4 dan 5 sengaja TIDAK memperbaiki apa pun secara otomatis:
// menyentuh posisi nyata tanpa keputusan manusia lebih berbahaya daripada
// mencatat selisih dan memberi tahu (plans/16 §8.1).
func (s *Service) Reconcile(ctx context.Context) {
	s.reportStaleClaims(ctx)

	positions, err := s.store.ListOpenPositions(ctx)
	if err != nil {
		s.logger.Error("rekonsiliasi: gagal membaca posisi", "error", err.Error())
		return
	}

	if len(positions) == 0 {
		return
	}

	byAccount := make(map[string][]model.Position)
	for _, pos := range positions {
		if pos.IsDryRun {
			continue
		}
		byAccount[pos.BrokerAccountID] = append(byAccount[pos.BrokerAccountID], pos)
	}

	for accountID, items := range byAccount {
		account, err := s.store.FindBrokerAccount(ctx, accountID, items[0].UserID)
		if err != nil {
			continue
		}
		// Akun MT5 dan akun yang sedang dipantau konektor lokal tidak boleh dipukul
		// dari IP server saat rekonsiliasi startup.
		if model.IsMetaTraderBrokerType(account.BrokerType) || s.resolveExecutionRoute(ctx, account) == routeConnector {
			continue
		}

		client, err := s.client(ctx, account)
		if err != nil {
			s.logger.Warn("rekonsiliasi: broker tidak terhubung",
				"account_id", accountID, "error", err.Error())
			continue
		}

		live, err := client.ListPositions(ctx)
		if err != nil {
			s.logger.Warn("rekonsiliasi: posisi broker tidak terbaca",
				"account_id", accountID, "error", err.Error())
			continue
		}

		liveTickets := make(map[string]broker.PositionState, len(live))
		for _, item := range live {
			liveTickets[item.Ticket] = item
		}

		localTickets := make(map[string]bool, len(items))
		for i := range items {
			pos := &items[i]
			localTickets[pos.TicketNumber] = true

			state, alive := liveTickets[pos.TicketNumber]
			if !alive {
				// Ada di DB, tidak ada di broker: catat penutupan.
				s.syncPosition(ctx, pos)
				continue
			}

			// Cocokkan SL/TP: hanya dicatat bila berbeda, tidak diubah.
			if !almostEqual(state.StopLoss, pos.StopLoss) || !almostEqual(state.TakeProfit, pos.TakeProfit) {
				s.logger.Warn("rekonsiliasi: SL/TP berbeda dengan catatan",
					"position_id", pos.ID,
					"ticket", pos.TicketNumber,
					"db_sl", pos.StopLoss, "broker_sl", state.StopLoss,
					"db_tp", pos.TakeProfit, "broker_tp", state.TakeProfit)
			}
		}

		// Ada di broker, tidak ada di DB: jangan ditutup, cukup dilaporkan.
		// Pada akun crypto futures, posisi manual di pair lain adalah hal wajar
		// sehingga dicatat di level Info agar tidak memicu false alarm operator.
		for ticket := range liveTickets {
			if !localTickets[ticket] {
				if model.IsCryptoBrokerType(account.BrokerType) {
					s.logger.Info("rekonsiliasi: posisi manual di exchange diabaikan",
						"account_id", accountID, "ticket", ticket)
				} else {
					s.logger.Error("rekonsiliasi: posisi tak terlacak di broker",
						"account_id", accountID, "ticket", ticket)
				}
			}
		}
	}
}

func mapCloseReason(reason broker.CloseReason) string {
	switch reason {
	case broker.CloseReasonTP:
		return model.PositionStatusClosedTP
	case broker.CloseReasonSL:
		return model.PositionStatusClosedSL
	default:
		return model.PositionStatusClosedManual
	}
}

func absDistance(a, b float64) float64 {
	d := a - b
	if d < 0 {
		return -d
	}
	return d
}

func almostEqual(a, b float64) bool {
	const epsilon = 0.0000001
	return absDistance(a, b) < epsilon
}

func roundTo(value float64, digits int) float64 {
	factor := math.Pow(10, float64(digits))
	return math.Round(value*factor) / factor
}
