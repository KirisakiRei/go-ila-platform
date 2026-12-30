package service

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/timezone"
	"ila/backend/pkg/apperror"
)

// JournalQuery adalah permintaan jurnal eksekusi dari antarmuka.
//
// Semua kolom opsional. PeriodeHari dipakai bila From/To kosong agar
// antarmuka cukup mengirim "30" untuk jurnal 30 hari terakhir.
type JournalQuery struct {
	From            time.Time
	To              time.Time
	Hari            int
	BrokerAccountID string
	Strategy        string
	Symbol          string
	EvalStatus      string
	HTF             string
	LTF             string
	// LimitPositions dan LimitSkipped membatasi jumlah baris per bagian.
	LimitPositions int
	LimitSkipped   int
	// HalamanSkipped adalah halaman daftar peluang terlewat, dimulai dari 1.
	HalamanSkipped int
}

// DefaultJournalDays adalah rentang bawaan jurnal bila pengguna tidak memilih.
//
// Tiga puluh hari dipilih karena cukup memuat banyak trade untuk menilai
// strategi, tanpa memuat riwayat begitu lama sampai halaman berat.
const DefaultJournalDays = 30

// JournalRepositoryReader membaca data jurnal eksekusi user.
type JournalRepositoryReader interface {
	ListPositions(ctx context.Context, userID string, filter repository.JournalFilter, limit int) ([]model.Position, error)
	Stats(ctx context.Context, userID string, filter repository.JournalFilter) (repository.JournalStats, error)
	ListSkipped(ctx context.Context, userID string, filter repository.JournalFilter, offset, limit int) ([]model.UserSignal, error)
	CountSkipped(ctx context.Context, userID string, filter repository.JournalFilter) (int, error)
}

// SignalDetailReader membaca rincian sinyal untuk melengkapi daftar peluang
// yang terlewat. Tanpa ini, baris "tidak tereksekusi" hanya berisi id sinyal.
type SignalDetailReader interface {
	FindSignal(ctx context.Context, signalID string) (*model.Signal, error)
}

// Journal menyusun jurnal eksekusi: posisi, ringkasan, dan peluang terlewat.
//
// Jurnal ini sengaja membaca ulang posisi lewat repository sendiri, bukan
// memakai Positions(), karena jurnal butuh filter rentang, ringkasan agregat,
// dan daftar sinyal yang tidak menjadi posisi - kebutuhan yang tidak dimiliki
// daftar posisi biasa.
func (s *tradingService) Journal(ctx context.Context, userID string, query JournalQuery) (*dto.JournalResponse, error) {
	switch query.EvalStatus {
	case "", model.EvalPending, model.EvalRunning, model.EvalTP, model.EvalSL, model.EvalNoEntry, model.EvalUnknown:
	default:
		return nil, fmt.Errorf("%w: eval_status must be PENDING, RUNNING, TP, SL, NO_ENTRY, UNKNOWN, or empty", apperror.ErrBadRequest)
	}
	filter := jurnalFilter(query)

	limitPositions := query.LimitPositions
	if limitPositions <= 0 || limitPositions > DefaultPositionLimit {
		limitPositions = DefaultPositionLimit
	}
	limitSkipped := query.LimitSkipped
	if limitSkipped <= 0 || limitSkipped > DefaultPositionLimit {
		limitSkipped = DefaultPositionLimit
	}

	// Nomor halaman dijaga minimal 1 agar offset tidak pernah negatif.
	halamanSkipped := query.HalamanSkipped
	if halamanSkipped < 1 {
		halamanSkipped = 1
	}
	offsetSkipped := (halamanSkipped - 1) * limitSkipped

	rows, err := s.journal.ListPositions(ctx, userID, filter, limitPositions)
	if err != nil {
		return nil, err
	}

	stats, err := s.journal.Stats(ctx, userID, filter)
	if err != nil {
		return nil, err
	}

	skipped, err := s.journal.ListSkipped(ctx, userID, filter, offsetSkipped, limitSkipped)
	if err != nil {
		return nil, err
	}

	totalSkipped, err := s.journal.CountSkipped(ctx, userID, filter)
	if err != nil {
		return nil, err
	}

	sources, err := s.positionSources(ctx, rows)
	if err != nil {
		return nil, err
	}
	currencies := s.accountCurrencyMap(ctx, userID)
	positionsResp := jurnalPositionsResponse(rows, sources, currencies)
	statsResp := jurnalStatsResponse(stats)
	statsResp.Currency, statsResp.MixedCurrencies = resolveJournalCurrency(filter.BrokerAccountID, positionsResp, currencies)

	return &dto.JournalResponse{
		Stats:       statsResp,
		Positions:   positionsResp,
		Skipped:     s.jurnalSkippedResponse(ctx, skipped),
		SkippedMeta: jurnalMetaResponse(halamanSkipped, limitSkipped, totalSkipped),
		Filters: dto.JournalFiltersResponse{
			From:            formatOptionalDay(filter.From),
			To:              formatOptionalDay(filter.To),
			BrokerAccountID: filter.BrokerAccountID,
			StrategyVersion: filter.StrategyVersion,
			Symbol:          filter.Symbol,
			EvalStatus:      filter.EvalStatus,
			Htf:             filter.HTF,
			Ltf:             filter.LTF,
		},
	}, nil
}

// jurnalFilter menerjemahkan permintaan antarmuka menjadi filter repository.
//
// Rentang hari dihitung pada zona hari akuntansi (WIB) agar "30 hari" berarti
// 30 hari kalender pengguna, bukan 30x24 jam sejak jam server.
func jurnalFilter(query JournalQuery) repository.JournalFilter {
	filter := repository.JournalFilter{
		From:            query.From,
		To:              query.To,
		BrokerAccountID: query.BrokerAccountID,
		StrategyVersion: query.Strategy,
		Symbol:          query.Symbol,
		EvalStatus:      query.EvalStatus,
		HTF:             query.HTF,
		LTF:             query.LTF,
	}

	if filter.From.IsZero() && filter.To.IsZero() {
		hari := query.Hari
		if hari <= 0 {
			hari = DefaultJournalDays
		}
		sekarang := time.Now().In(timezone.WIB)
		awalHari := time.Date(sekarang.Year(), sekarang.Month(), sekarang.Day(), 0, 0, 0, 0, timezone.WIB)
		filter.From = awalHari.AddDate(0, 0, -(hari - 1))
		// To eksklusif: awal hari berikutnya.
		filter.To = awalHari.AddDate(0, 0, 1)
	}

	return filter
}

// jurnalStatsResponse menghitung turunan angka yang dipakai antarmuka.
//
// Winrate hanya memakai penutupan yang hasilnya diketahui: menghitung posisi
// manual tanpa laporan broker sebagai "kalah" akan membuat statistik tampak
// lebih buruk daripada kenyataan.
func jurnalStatsResponse(stats repository.JournalStats) dto.JournalStatsResponse {
	selesai := stats.ClosedTP + stats.ClosedSL + stats.ClosedManual

	out := dto.JournalStatsResponse{
		TotalPositions:  stats.TotalPositions,
		OpenPositions:   stats.OpenPositions,
		ClosedTP:        stats.ClosedTP,
		ClosedSL:        stats.ClosedSL,
		ClosedManual:    stats.ClosedManual,
		Untracked:       stats.Untracked,
		Wins:            stats.Wins,
		Losses:          stats.Losses,
		TotalR:          round2(stats.TotalR),
		TotalProfit:     round2(stats.TotalProfit),
		DryRunPositions: stats.DryRunPositions,
	}

	if dievaluasi := stats.Wins + stats.Losses; dievaluasi > 0 {
		out.WinRate = math.Round(float64(stats.Wins)/float64(dievaluasi)*10000) / 100
		out.AverageR = round2(stats.TotalR / float64(dievaluasi))
	}

	_ = selesai
	return out
}

// jurnalPositionsResponse memetakan posisi ke bentuk tampilan.
func jurnalPositionsResponse(rows []model.Position, sources map[string]model.Signal, accountCurrencies map[string]string) []dto.PositionResponse {
	out := make([]dto.PositionResponse, 0, len(rows))
	for i := range rows {
		pos := &rows[i]
		source := sources[pos.SourceSignalID]
		cur := pos.Currency
		if cur == "" && accountCurrencies != nil {
			cur = accountCurrencies[pos.BrokerAccountID]
		}
		if cur == "" {
			cur = "USD"
		}
		sigEntry := pos.SignalEntryPrice
		if sigEntry <= 0 && source.EntryPrice > 0 {
			sigEntry = source.EntryPrice
		}
		out = append(out, dto.PositionResponse{
			SourceSignalID:      pos.SourceSignalID,
			Htf:                 source.Htf,
			Ltf:                 source.Ltf,
			FeedSource:          source.FeedSource,
			BrokerAccountID:     pos.BrokerAccountID,
			ID:                  pos.ID,
			Symbol:              pos.Symbol,
			StrategyVersion:     pos.StrategyVersion,
			Direction:           pos.Direction,
			TicketNumber:        pos.TicketNumber,
			LotSize:             pos.LotSize,
			OpenPrice:           pos.OpenPrice,
			SignalEntryPrice:    sigEntry,
			StopLoss:            pos.StopLoss,
			InitialStopLoss:     pos.InitialStopLoss,
			TakeProfit:          pos.TakeProfit,
			ExitPrice:           pos.ExitPrice,
			ProfitLoss:          pos.ProfitLoss,
			Currency:            cur,
			OutcomeR:            pos.OutcomeR,
			RiskPercent:         pos.RiskPercent,
			Status:              pos.Status,
			IsDryRun:            pos.IsDryRun,
			BreakevenMovedAt:    pos.BreakevenMovedAt,
			PartialClosedAt:     pos.PartialClosedAt,
			PartialClosedLot:    pos.PartialClosedLot,
			PartialClosePrice:   pos.PartialClosePrice,
			PartialClosedProfit: pos.PartialClosedProfit,
			OpenedAt:            pos.OpenedAt,
			OpenedAtPair:        dto.NewTimePair(pos.OpenedAt),
			ClosedAt:            pos.ClosedAt,
			ClosedAtPair:        dto.NewTimePairPtr(pos.ClosedAt),
			PnLKnown:            pnlKnown(pos),
		})
	}
	return out
}

func resolveJournalCurrency(accountID string, positions []dto.PositionResponse, accountCurrencies map[string]string) (string, bool) {
	if accountID != "" {
		if c := accountCurrencies[accountID]; c != "" {
			return c, false
		}
		for _, p := range positions {
			if p.Currency != "" {
				return p.Currency, false
			}
		}
		return "USD", false
	}
	seen := make(map[string]bool)
	var single string
	for _, p := range positions {
		c := p.Currency
		if c == "" {
			c = "USD"
		}
		if !seen[c] {
			seen[c] = true
			single = c
		}
	}
	if len(seen) > 1 {
		return "", true
	}
	if len(seen) == 1 {
		return single, false
	}
	for _, c := range accountCurrencies {
		if c != "" && !seen[c] {
			seen[c] = true
			single = c
		}
	}
	if len(seen) > 1 {
		return "", true
	}
	if len(seen) == 1 {
		return single, false
	}
	return "USD", false
}

// jurnalSkippedResponse melengkapi peluang terlewat dengan rincian sinyal.
//
// Kegagalan membaca satu sinyal tidak menggugurkan barisnya: pengguna tetap
// perlu tahu bahwa peluang itu ada, walau rincian harganya tidak tersedia.
//
// Hasil evaluasi dibaca dari checkpoint runner; GET tidak mengambil candle atau menulis hasil.
func (s *tradingService) jurnalSkippedResponse(ctx context.Context, rows []model.UserSignal) []dto.JournalSkippedResponse {
	out := make([]dto.JournalSkippedResponse, 0, len(rows))
	for i := range rows {
		us := &rows[i]
		item := dto.JournalSkippedResponse{
			SignalID:     us.SignalID,
			Status:       us.Status,
			Reason:       us.RejectReason,
			OccurredAt:   us.CreatedAt,
			OccurredPair: dto.NewTimePair(us.CreatedAt),
		}
		var signal *model.Signal
		if us.EvalSnapshot != "" {
			var snapshot model.Signal
			if err := json.Unmarshal([]byte(us.EvalSnapshot), &snapshot); err == nil {
				signal = &snapshot
			}
		}
		if us.EvalSnapshot == "" && s.signalDetail != nil {
			// Missing details do not remove the persisted evaluation from the journal.
			if detail, err := s.signalDetail.FindSignal(ctx, us.SignalID); err == nil {
				signal = detail
			}
		}
		if signal != nil {
			if !signal.PublishedAt.IsZero() {
				item.OccurredAt = signal.PublishedAt
				item.OccurredPair = dto.NewTimePair(signal.PublishedAt)
			}
			item.Symbol = signal.Symbol
			item.StrategyVersion = signal.StrategyVersion
			item.Direction = signal.Direction
			item.Htf = signal.Htf
			item.Ltf = signal.Ltf
			item.EntryPrice = signal.EntryPrice
			item.StopLoss = signal.StopLoss
			item.TakeProfit = signal.TakeProfit
			item.RiskReward = signal.RiskReward
		}
		item.EvalStatus = us.EvalStatus
		item.EvalCheckedAt = us.EvalCheckedAt
		item.EvalEvidence = us.EvalEvidence
		item.EvalEntryAt = us.EvalEntryAt
		item.EvalAt = us.EvalAt
		item.EvalPrice = us.EvalPrice
		item.EvalRLower = us.EvalRLower
		item.EvalNote = us.EvalNote
		out = append(out, item)
	}
	return out
}

// jurnalMetaResponse menyusun ringkasan halaman untuk daftar peluang terlewat.
//
// Total halaman dibulatkan ke atas supaya sisa baris tetap punya halaman.
// Halaman yang melewati batas (mis. filter berubah saat pengguna sedang di
// halaman 5) tidak menghasilkan foto halaman kosong tanpa penjelasan: has_more
// bernilai false dan antarmuka dapat memindahkan pengguna ke halaman terakhir.
func jurnalMetaResponse(halaman, perHalaman, total int) dto.JournalMetaResponse {
	halamanTotal := 0
	if perHalaman > 0 {
		halamanTotal = (total + perHalaman - 1) / perHalaman
	}

	return dto.JournalMetaResponse{
		Page:       halaman,
		PerPage:    perHalaman,
		Total:      total,
		TotalPages: halamanTotal,
		HasMore:    halaman*perHalaman < total,
	}
}

// formatOptionalDay menulis waktu sebagai tanggal pada zona hari akuntansi.
func formatOptionalDay(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.In(timezone.WIB).Format("2006-01-02")
}

// round2 membulatkan ke dua desimal untuk tampilan.
func round2(v float64) float64 {
	return math.Round(v*100) / 100
}
