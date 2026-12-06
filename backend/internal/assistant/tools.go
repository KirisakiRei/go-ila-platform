package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/timezone"
	"ila/backend/pkg/apperror"
)

// ToolDeps mengumpulkan dependensi sempit untuk mengeksekusi tool milik user.
// Didefinisikan sebagai antarmuka di sisi pemakai agar paket assistant bebas
// dari import cycle dengan paket service.
type ToolDeps struct {
	Signals interface {
		Signals(ctx context.Context, userID string, limit int) ([]dto.SignalResponse, error)
	}
	SignalByID interface {
		FindSignal(ctx context.Context, signalID string) (*model.Signal, error)
		FindUserSignal(ctx context.Context, userID, signalID string) (*model.UserSignal, error)
	}
	Journal interface {
		ListPositions(ctx context.Context, userID string, filter repository.JournalFilter, limit int) ([]model.Position, error)
		ListSkipped(ctx context.Context, userID string, filter repository.JournalFilter, offset, limit int) ([]model.UserSignal, error)
		Stats(ctx context.Context, userID string, filter repository.JournalFilter) (repository.JournalStats, error)
	}
	Accounts interface {
		List(ctx context.Context, userID string) ([]dto.AccountResponse, error)
		ListSubscriptions(ctx context.Context, userID string) ([]dto.SubscriptionResponse, error)
		Subscribe(ctx context.Context, userID string, req dto.CreateSubscriptionRequest) (*dto.SubscriptionResponse, error)
		Unsubscribe(ctx context.Context, userID, subscriptionID string) error
	}
	WatchTimeframes interface {
		ListByUser(ctx context.Context, userID string) ([]model.AccountPairTimeframe, error)
	}
	Backtest interface {
		Kuota(ctx context.Context, userID string) (dto.BacktestQuotaResponse, error)
		Riwayat(ctx context.Context, userID string, limit, offset int) ([]dto.BacktestRunResponse, int64, error)
		Ambil(ctx context.Context, userID, id string) (dto.BacktestRunDetailResponse, error)
		TradeDaftar(ctx context.Context, userID, id string, limit, offset int) ([]dto.BacktestTradeDTO, int64, error)
		Buat(ctx context.Context, userID string, req dto.BacktestCreateRequest) (dto.BacktestRunResponse, error)
		TryFillFromCache(ctx context.Context, userID, runID string) (*dto.BacktestRunResponse, bool, error)
	}
	Pairs interface {
		Catalog(ctx context.Context) (dto.PairCatalogResponse, error)
		ResolveSymbol(ctx context.Context, symbol string) (string, error)
	}
	PairMeta interface {
		FindPairBySymbol(ctx context.Context, symbol string) (*model.TradingPair, error)
	}
	Candles interface {
		Candles(ctx context.Context, symbol, feed, timeframe string, limit int) ([]market.Candle, string, error)
	}
	Quota interface {
		FindDailySummary(ctx context.Context, userID, day string) (*model.DailySummary, error)
	}
	Users interface {
		FindByID(ctx context.Context, id string) (*model.User, error)
	}
	Features interface {
		Feature(ctx context.Context, tier, key, fallback string) string
	}
	MaxDailyTrades int
	Clock          func() time.Time
}

// ToolDefinitions mengembalikan skema 7 tool resmi yang dikenali 9router.
func ToolDefinitions() []ToolDefinition {
	return []ToolDefinition{
		{
			Type: "function",
			Function: ToolFunctionSchema{
				Name:        "get_signals",
				Description: "Membaca daftar sinyal dan radar aktif milik pengguna saat ini (termasuk detail htf_sweep, cisd, summary, reject_reason, dan status evaluasi).",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"symbol": {"type": "string", "description": "Simbol pair opsional, mis. XAUUSD, EURUSD, USTEC, USDJPY"},
						"htf": {"type": "string", "description": "Filter timeframe besar opsional, mis. H4, D1, H1, M15, W"},
						"signal_id": {"type": "string", "description": "Ambil detail satu sinyal spesifik berdasarkan signal_id"},
						"only_radar": {"type": "boolean", "description": "Jika true, hanya ambil setup yang masih menunggu (WAIT_*)"},
						"limit": {"type": "integer", "description": "Maksimal baris (default 10, maksimal 15)"}
					}
				}`),
			},
		},
		{
			Type: "function",
			Function: ToolFunctionSchema{
				Name:        "get_positions_and_journal",
				Description: "Membaca riwayat posisi akun broker (OPEN/CLOSED_TP/CLOSED_SL/CLOSED_MANUAL), statistik ringkas, dan riwayat sinyal tidak tereksekusi (simulasi/forward test).",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"symbol": {"type": "string", "description": "Filter simbol opsional, mis. XAUUSD"},
						"status": {"type": "string", "description": "Filter opsional: OPEN, CLOSED_TP, CLOSED_SL, CLOSED_MANUAL, atau SKIPPED (khusus sinyal tidak tereksekusi)"},
						"limit": {"type": "integer", "description": "Maksimal baris (default 10, maksimal 15)"}
					}
				}`),
			},
		},
		{
			Type: "function",
			Function: ToolFunctionSchema{
				Name:        "inspect_trade_candles",
				Description: "Mengambil data candle historis aktual (waktu WIB/NY, OHLC, serta tipe bullish/bearish/doji) langsung dari feed resmi pair untuk menganalisa ulang setup HTF/LTF sesuai New ILA 2.0 dan memverifikasi penyebab menyentuh SL/TP.",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"symbol": {"type": "string", "description": "Simbol pair, mis. XAUUSD, EURUSD, USTEC"},
						"timeframe": {"type": "string", "description": "Timeframe candle: M1, M5, M15, H1, H4, D1, W"},
						"from_iso": {"type": "string", "description": "Batas awal waktu ISO-8601/RFC3339 opsional"},
						"to_iso": {"type": "string", "description": "Batas akhir waktu ISO-8601/RFC3339 opsional"},
						"limit": {"type": "integer", "description": "Maksimal jumlah candle dikembalikan (default 40, maks 80)"}
					},
					"required": ["symbol", "timeframe"]
				}`),
			},
		},
		{
			Type: "function",
			Function: ToolFunctionSchema{
				Name:        "get_watchlist_and_quotas",
				Description: "Membaca daftar pair yang sedang dipantau pengguna, jumlah akun broker terhubung, sisa kuota simbol sesuai tier, dan kuota trade harian hari ini.",
				Parameters:  json.RawMessage(`{"type": "object", "properties": {}}`),
			},
		},
		{
			Type: "function",
			Function: ToolFunctionSchema{
				Name:        "get_available_pairs",
				Description: "Membaca daftar pair aktif yang tersedia di katalog platform untuk dipantau.",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"search": {"type": "string", "description": "Kata kunci opsional, mis. JPY, XAU, EUR, USD"}
					}
				}`),
			},
		},
		{
			Type: "function",
			Function: ToolFunctionSchema{
				Name:        "subscribe_pair",
				Description: "Langsung menambahkan pair ke daftar pantau (watchlist) pengguna. Terapkan hanya jika pengguna meminta untuk memantau atau menambahkan pair.",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"symbol": {"type": "string", "description": "Simbol pair yang ingin dipantau, mis. USDJPY, XAUUSD"}
					},
					"required": ["symbol"]
				}`),
			},
		},
		{
			Type: "function",
			Function: ToolFunctionSchema{
				Name:        "unsubscribe_pair",
				Description: "Langsung menghapus pair dari daftar pantau (watchlist) pengguna. Terapkan hanya jika pengguna meminta berhenti memantau atau menghapus pair.",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"symbol": {"type": "string", "description": "Simbol pair yang ingin dihapus dari pantauan"}
					},
					"required": ["symbol"]
				}`),
			},
		},
		{
			Type: "function",
			Function: ToolFunctionSchema{
				Name:        "get_backtest_summary",
				Description: "Membaca daftar atau detail hasil backtest milik pengguna untuk pair yang aktif dipantau (paket Plus ke atas), lengkap dengan statistik performa (win rate, total R, max drawdown, profit factor, pola loss).",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"run_id": {"type": "string", "description": "ID run backtest spesifik (opsional)"},
						"symbol": {"type": "string", "description": "Filter simbol pair yang sedang dipantau (opsional)"},
						"limit": {"type": "integer", "description": "Maksimal jumlah riwayat run (default 5, maks 10)"}
					}
				}`),
			},
		},
		{
			Type: "function",
			Function: ToolFunctionSchema{
				Name:        "run_backtest",
				Description: "Menjalankan simulasi backtest ILA 2.0 untuk pair yang aktif dipantau (paket Plus ke atas, memotong kuota backtest harian). Bila rentang historis sudah ada di cache, ringkasan hasil langsung dikembalikan; bila belum, masuk antrean latar.",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"symbol": {"type": "string", "description": "Simbol pair yang sedang dipantau, mis. XAUUSD"},
						"htf": {"type": "string", "description": "Timeframe besar: W, D1, H4, H1, M15"},
						"ltf": {"type": "string", "description": "Timeframe kecil pasangannya: H4, H1, M15, M5, M1"},
						"from_date": {"type": "string", "description": "Tanggal mulai (YYYY-MM-DD atau ISO-8601)"},
						"to_date": {"type": "string", "description": "Tanggal akhir (YYYY-MM-DD atau ISO-8601)"},
						"equity": {"type": "number", "description": "Modal awal opsional (default 10000)"},
						"risk_percent": {"type": "number", "description": "Risiko per trade dalam persen opsional (default 0.5, maks 5)"}
					},
					"required": ["symbol", "htf", "ltf", "from_date", "to_date"]
				}`),
			},
		},
	}
}

// ToolExecResult membawa JSON keluaran tool, ringkasan singkat untuk badge UI,
// serta event perubahan state bila ada aksi tulis (subscribe/unsubscribe).
type ToolExecResult struct {
	OutputJSON string
	OK         bool
	Summary    string
	Action     *ActionAppliedEvent
}

// ToolStartLabel menyusun teks status manusiawi saat tool mulai dijalankan.
func ToolStartLabel(name, rawArgs string) string {
	var args map[string]any
	_ = json.Unmarshal([]byte(rawArgs), &args)
	sym, _ := args["symbol"].(string)
	sym = strings.ToUpper(strings.TrimSpace(sym))

	switch name {
	case "get_signals":
		if sym != "" {
			return fmt.Sprintf("Memeriksa sinyal %s...", sym)
		}
		return "Memeriksa sinyal dan radar..."
	case "get_positions_and_journal":
		if sym != "" {
			return fmt.Sprintf("Membaca riwayat posisi %s...", sym)
		}
		return "Membaca riwayat posisi & jurnal..."
	case "inspect_trade_candles":
		tf, _ := args["timeframe"].(string)
		if sym != "" && tf != "" {
			return fmt.Sprintf("Memeriksa candle %s %s...", sym, strings.ToUpper(tf))
		}
		return "Memeriksa data candle pasar..."
	case "get_watchlist_and_quotas":
		return "Memeriksa watchlist & kuota..."
	case "get_available_pairs":
		return "Memeriksa katalog pair aktif..."
	case "subscribe_pair":
		if sym != "" {
			return fmt.Sprintf("Menambahkan %s ke pantauan...", sym)
		}
		return "Menambahkan pair ke pantauan..."
	case "unsubscribe_pair":
		if sym != "" {
			return fmt.Sprintf("Menghapus %s dari pantauan...", sym)
		}
		return "Menghapus pair dari pantauan..."
	case "get_backtest_summary":
		if sym != "" {
			return fmt.Sprintf("Membaca rangkuman backtest %s...", sym)
		}
		return "Membaca rangkuman backtest..."
	case "run_backtest":
		if sym != "" {
			return fmt.Sprintf("Menjalankan backtest %s...", sym)
		}
		return "Menjalankan simulasi backtest..."
	default:
		return "Menjalankan pemeriksaan data..."
	}
}

// ExecuteTool menjalankan satu tool call dengan userID yang selalu dikunci dari
// sesi autentikasi server.
func ExecuteTool(ctx context.Context, deps ToolDeps, userID, name, rawArgs string) ToolExecResult {
	switch name {
	case "get_signals":
		return execGetSignals(ctx, deps, userID, rawArgs)
	case "get_positions_and_journal":
		return execGetPositionsAndJournal(ctx, deps, userID, rawArgs)
	case "inspect_trade_candles":
		return execInspectTradeCandles(ctx, deps, userID, rawArgs)
	case "get_watchlist_and_quotas":
		return execGetWatchlistAndQuotas(ctx, deps, userID)
	case "get_available_pairs":
		return execGetAvailablePairs(ctx, deps, rawArgs)
	case "subscribe_pair":
		return execSubscribePair(ctx, deps, userID, rawArgs)
	case "unsubscribe_pair":
		return execUnsubscribePair(ctx, deps, userID, rawArgs)
	case "get_backtest_summary":
		return execGetBacktestSummary(ctx, deps, userID, rawArgs)
	case "run_backtest":
		return execRunBacktest(ctx, deps, userID, rawArgs)
	default:
		return toolErr("UNKNOWN_TOOL", fmt.Sprintf("Tool %q tidak dikenal.", name), "Tool tidak tersedia")
	}
}

// watchedSymbolSet mengembalikan himpunan simbol yang benar-benar aktif dipantau
// user saat ini (terdaftar di watchlist aktif dan, bila ada saklar timeframe,
// minimal satu cycle memiliki is_watch = true). Fail-closed jika layanan akun tidak ada.
func watchedSymbolSet(ctx context.Context, deps ToolDeps, userID string) (map[string]bool, error) {
	if deps.Accounts == nil {
		return map[string]bool{}, nil
	}
	subs, err := deps.Accounts.ListSubscriptions(ctx, userID)
	if err != nil {
		return nil, err
	}
	watched := make(map[string]bool, len(subs))
	for _, s := range subs {
		if s.IsActive {
			sym := strings.ToUpper(strings.TrimSpace(s.Symbol))
			if sym != "" {
				watched[sym] = true
			}
		}
	}
	if deps.WatchTimeframes != nil && len(watched) > 0 {
		rows, tfErr := deps.WatchTimeframes.ListByUser(ctx, userID)
		if tfErr == nil && len(rows) > 0 {
			hasRows := make(map[string]bool)
			hasActiveWatch := make(map[string]bool)
			for _, r := range rows {
				sym := strings.ToUpper(strings.TrimSpace(r.Symbol))
				if sym == "" {
					continue
				}
				hasRows[sym] = true
				if r.IsWatch {
					hasActiveWatch[sym] = true
				}
			}
			for sym := range watched {
				if hasRows[sym] && !hasActiveWatch[sym] {
					delete(watched, sym)
				}
			}
		}
	}
	return watched, nil
}

func pairNotWatchedErr(symbol string) ToolExecResult {
	sym := strings.ToUpper(strings.TrimSpace(symbol))
	msg := fmt.Sprintf(
		"Pair %s belum diaktifkan di daftar pantau Anda, sehingga ILA AI tidak dapat menganalisis atau menjawab data pasar untuk pair tersebut. Aktifkan pantauan pair ini terlebih dahulu.",
		sym,
	)
	return toolErr("PAIR_NOT_WATCHED", msg, fmt.Sprintf("%s belum dipantau", sym))
}

// requireWatchedSymbol menegakkan aturan watchlist keras lintas seluruh tier:
// simbol wajib aktif di daftar pantau user sebelum data pasar/sinyal/backtest boleh diakses.
func requireWatchedSymbol(ctx context.Context, deps ToolDeps, userID, symbol string) (*ToolExecResult, map[string]bool) {
	watched, err := watchedSymbolSet(ctx, deps, userID)
	if err != nil {
		res := toolErr("QUERY_FAILED", "Gagal memeriksa daftar pantau Anda.", "Gagal cek watchlist")
		return &res, nil
	}
	sym := strings.ToUpper(strings.TrimSpace(symbol))
	if sym == "" || !watched[sym] {
		res := pairNotWatchedErr(sym)
		return &res, watched
	}
	return nil, watched
}

func effectiveTierForTool(ctx context.Context, deps ToolDeps, userID string) (string, bool) {
	now := time.Now().UTC()
	if deps.Clock != nil {
		now = deps.Clock()
	}
	if deps.Users == nil {
		return model.TierFree, false
	}
	u, err := deps.Users.FindByID(ctx, userID)
	if err != nil || u == nil {
		return model.TierFree, false
	}
	if u.Role == "admin" || u.Role == "superadmin" {
		return model.TierPioneer, true
	}
	switch {
	case u.TrialExpiresAt != nil && now.Before(*u.TrialExpiresAt):
		return model.TierTrial, false
	case u.TierExpiresAt != nil && now.After(*u.TierExpiresAt):
		return model.TierFree, false
	case u.Tier != "":
		return u.Tier, false
	default:
		return model.TierFree, false
	}
}

func requireBacktestTier(ctx context.Context, deps ToolDeps, userID string) *ToolExecResult {
	if deps.Users == nil {
		return nil
	}
	tier, isAdmin := effectiveTierForTool(ctx, deps, userID)
	if isAdmin {
		return nil
	}
	allowed := model.DefaultTierBacktestEnabled(tier)
	if deps.Features != nil {
		fallback := "false"
		if allowed {
			fallback = "true"
		}
		raw := strings.ToLower(strings.TrimSpace(deps.Features.Feature(ctx, tier, model.FeatureBacktestEnabled, fallback)))
		allowed = raw == "true" || raw == "1"
	}
	if !allowed {
		res := toolErr("FORBIDDEN", "Fitur backtest hanya tersedia mulai paket Plus ke atas. Silakan upgrade paket Anda terlebih dahulu.", "Backtest khusus Plus+")
		return &res
	}
	return nil
}

func resolveSymbolHint(ctx context.Context, deps ToolDeps, raw string) string {
	sym := strings.ToUpper(strings.TrimSpace(raw))
	if sym == "" {
		return ""
	}
	if deps.Pairs != nil {
		if resolved, err := deps.Pairs.ResolveSymbol(ctx, sym); err == nil && resolved != "" {
			return resolved
		}
	}
	switch sym {
	case "XAU", "GOLD":
		return "XAUUSD"
	case "NAS100", "US100", "NDX":
		return "USTEC"
	case "SPX500", "SPX":
		return "US500"
	case "EU":
		return "EURUSD"
	case "GU":
		return "GBPUSD"
	case "UJ":
		return "USDJPY"
	default:
		return sym
	}
}

func execGetSignals(ctx context.Context, deps ToolDeps, userID, rawArgs string) ToolExecResult {
	var in struct {
		Symbol    string `json:"symbol"`
		HTF       string `json:"htf"`
		SignalID  string `json:"signal_id"`
		OnlyRadar bool   `json:"only_radar"`
		Limit     int    `json:"limit"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &in)
	limit := clampLimit(in.Limit, 10, 15)

	if sigID := strings.TrimSpace(in.SignalID); sigID != "" && deps.SignalByID != nil {
		sig, err := deps.SignalByID.FindSignal(ctx, sigID)
		if err != nil {
			return toolErr("SIGNAL_NOT_FOUND", "Sinyal dengan ID tersebut tidak ditemukan. Jangan memotong ID; cari ulang memakai parameter symbol saja untuk melihat daftar sinyal terbaru.", "Sinyal tidak ditemukan")
		}
		if denied, _ := requireWatchedSymbol(ctx, deps, userID, sig.Symbol); denied != nil {
			return *denied
		}
		var us *model.UserSignal
		if foundUS, usErr := deps.SignalByID.FindUserSignal(ctx, userID, sigID); usErr == nil {
			us = foundUS
		}
		item := summarizeModelSignal(sig, us)
		return toolOK(map[string]any{"signals": []any{item}, "count": 1}, "1 sinyal ditemukan")
	}

	targetSym := resolveSymbolHint(ctx, deps, in.Symbol)
	var watched map[string]bool
	if targetSym != "" {
		var denied *ToolExecResult
		denied, watched = requireWatchedSymbol(ctx, deps, userID, targetSym)
		if denied != nil {
			return *denied
		}
	} else {
		var wErr error
		watched, wErr = watchedSymbolSet(ctx, deps, userID)
		if wErr != nil {
			return toolErr("QUERY_FAILED", "Gagal memeriksa daftar pantau Anda.", "Gagal cek watchlist")
		}
	}

	if deps.Signals == nil {
		return toolErr("UNAVAILABLE", "Layanan sinyal tidak tersedia.", "Gagal baca sinyal")
	}
	rows, err := deps.Signals.Signals(ctx, userID, 100)
	if err != nil {
		return toolErr("QUERY_FAILED", err.Error(), "Gagal baca sinyal")
	}

	targetHTF := strings.ToUpper(strings.TrimSpace(in.HTF))

	filtered := make([]map[string]any, 0, limit)
	for i := range rows {
		r := rows[i]
		if !watched[strings.ToUpper(strings.TrimSpace(r.Symbol))] {
			continue
		}
		if targetSym != "" && !strings.EqualFold(r.Symbol, targetSym) {
			continue
		}
		if targetHTF != "" && !strings.EqualFold(r.Htf, targetHTF) {
			continue
		}
		if in.OnlyRadar && !model.IsWaitingSignalStatus(r.Status) {
			continue
		}
		filtered = append(filtered, summarizeDTOSignal(&r))
		if len(filtered) >= limit {
			break
		}
	}

	return toolOK(map[string]any{
		"signals": filtered,
		"count":   len(filtered),
	}, fmt.Sprintf("%d sinyal ditemukan", len(filtered)))
}

func summarizeDTOSignal(r *dto.SignalResponse) map[string]any {
	item := map[string]any{
		"signal_id":        r.SignalID,
		"symbol":           r.Symbol,
		"strategy_version": r.StrategyVersion,
		"htf":              r.Htf,
		"ltf":              r.Ltf,
		"feed_source":      r.FeedSource,
		"direction":        r.Direction,
		"status":           r.Status,
		"entry_price":      r.EntryPrice,
		"stop_loss":        r.StopLoss,
		"take_profit":      r.TakeProfit,
		"risk_reward":      r.RiskReward,
		"published_at_wib": formatWIB(r.PublishedAt),
		"published_at_ny":  formatNY(r.PublishedAt),
		"expires_at_wib":   formatWIB(r.ExpiresAt),
		"summary":          r.Summary,
		"next_action":      r.NextAction,
		"is_executed":      r.IsExecuted,
	}
	if r.RejectReason != "" {
		item["reject_reason"] = r.RejectReason
	}
	if r.PositionStatus != "" {
		item["position_status"] = r.PositionStatus
		item["outcome_r"] = r.OutcomeR
	}
	if r.EvalStatus != "" {
		item["simulation_label"] = formatSimulationLabel(r.EvalStatus, r.EvalRLower)
		item["eval_note"] = r.EvalNote
	}
	if r.HtfSweep != nil {
		item["htf_sweep"] = compactSweep(r.HtfSweep)
	}
	if r.Cisd != nil {
		item["cisd"] = compactCISD(r.Cisd)
	}
	return item
}

func summarizeModelSignal(sig *model.Signal, us *model.UserSignal) map[string]any {
	item := map[string]any{
		"signal_id":        sig.SignalID,
		"symbol":           sig.Symbol,
		"strategy_version": sig.StrategyVersion,
		"htf":              sig.Htf,
		"ltf":              sig.Ltf,
		"feed_source":      sig.FeedSource,
		"direction":        sig.Direction,
		"status":           sig.Status,
		"entry_price":      sig.EntryPrice,
		"stop_loss":        sig.StopLoss,
		"take_profit":      sig.TakeProfit,
		"risk_reward":      sig.RiskReward,
		"published_at_wib": formatWIB(sig.PublishedAt),
		"published_at_ny":  formatNY(sig.PublishedAt),
		"expires_at_wib":   formatWIB(sig.ExpiresAt),
		"summary":          sig.Summary,
		"next_action":      sig.NextAction,
	}
	if sig.HtfSweepJSON != "" {
		var sweep dto.SignalHtfSweep
		if json.Unmarshal([]byte(sig.HtfSweepJSON), &sweep) == nil {
			item["htf_sweep"] = compactSweep(&sweep)
		}
	}
	if sig.CisdJSON != "" {
		var cisd dto.SignalCISD
		if json.Unmarshal([]byte(sig.CisdJSON), &cisd) == nil {
			item["cisd"] = compactCISD(&cisd)
		}
	}
	if us != nil {
		item["user_status"] = us.Status
		if us.RejectReason != "" {
			item["reject_reason"] = us.RejectReason
		}
		if us.EvalStatus != "" {
			item["simulation_label"] = formatSimulationLabel(us.EvalStatus, us.EvalRLower)
			item["eval_note"] = us.EvalNote
		}
	}
	return item
}

func compactSweep(s *dto.SignalHtfSweep) map[string]any {
	out := map[string]any{
		"detected":          s.Detected,
		"sweep_in_progress": s.SweepInProgress,
		"direction":         s.Direction,
		"details":           s.Details,
		"stop_loss":         s.StopLoss,
	}
	if s.SweepTime != nil {
		out["sweep_time_wib"] = formatWIB(*s.SweepTime)
		out["sweep_time_ny"] = formatNY(*s.SweepTime)
	}
	if s.FVG != nil {
		out["fvg"] = map[string]any{
			"type":   s.FVG.Type,
			"top":    s.FVG.Top,
			"bottom": s.FVG.Bottom,
		}
	}
	if s.SweepCandle != nil {
		out["candle_sweep"] = compactCandle(s.SweepCandle)
	}
	if s.SweptCandle != nil {
		out["candle_yang_disapu"] = compactCandle(s.SweptCandle)
	}
	return out
}

func compactCISD(c *dto.SignalCISD) map[string]any {
	out := map[string]any{
		"detected":    c.Detected,
		"direction":   c.Direction,
		"level_cisd":  c.CISDLevel,
		"sl_ekstrem":  c.ExtremeSL,
		"harga_entry": c.EntryPrice,
		"ringkasan":   c.Details,
	}
	if c.BreakTime != nil {
		out["waktu_konfirmasi_wib"] = formatWIB(*c.BreakTime)
		out["waktu_konfirmasi_ny"] = formatNY(*c.BreakTime)
	}
	if c.RefCandle != nil {
		out["candle_acuan_engine"] = compactCandle(c.RefCandle)
	}
	if c.BreakCandle != nil {
		out["candle_penembus"] = compactCandle(c.BreakCandle)
	}
	return out
}

func compactCandle(c *dto.SignalCandle) map[string]any {
	return map[string]any{
		"waktu_wib":   formatWIB(c.Timestamp),
		"waktu_ny":    formatNY(c.Timestamp),
		"arah_candle": candleType(c.Open, c.Close),
		"open":        c.Open,
		"high":        c.High,
		"low":         c.Low,
		"close":       c.Close,
		"sudah_tutup": c.IsClosed,
	}
}

func execGetPositionsAndJournal(ctx context.Context, deps ToolDeps, userID, rawArgs string) ToolExecResult {
	if deps.Journal == nil {
		return toolErr("UNAVAILABLE", "Repositori jurnal tidak tersedia.", "Jurnal tidak tersedia")
	}
	var in struct {
		Symbol string `json:"symbol"`
		Status string `json:"status"`
		Limit  int    `json:"limit"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &in)
	limit := clampLimit(in.Limit, 10, 15)
	sym := resolveSymbolHint(ctx, deps, in.Symbol)
	status := strings.ToUpper(strings.TrimSpace(in.Status))

	var watched map[string]bool
	if sym != "" {
		var denied *ToolExecResult
		denied, watched = requireWatchedSymbol(ctx, deps, userID, sym)
		if denied != nil {
			return *denied
		}
	} else {
		var wErr error
		watched, wErr = watchedSymbolSet(ctx, deps, userID)
		if wErr != nil {
			return toolErr("QUERY_FAILED", "Gagal memeriksa daftar pantau Anda.", "Gagal cek watchlist")
		}
	}

	filter := repository.JournalFilter{Symbol: sym}
	stats, _ := deps.Journal.Stats(ctx, userID, filter)

	out := map[string]any{
		"stats": map[string]any{
			"total_positions": stats.TotalPositions,
			"open_positions":  stats.OpenPositions,
			"closed_tp":       stats.ClosedTP,
			"closed_sl":       stats.ClosedSL,
			"closed_manual":   stats.ClosedManual,
			"wins":            stats.Wins,
			"losses":          stats.Losses,
			"total_r":         stats.TotalR,
			"total_profit":    stats.TotalProfit,
		},
	}

	totalCount := 0
	if status != "SKIPPED" {
		posFilter := filter
		if status != "" {
			posFilter.Status = status
		}
		positions, err := deps.Journal.ListPositions(ctx, userID, posFilter, limit)
		if err != nil {
			return toolErr("QUERY_FAILED", err.Error(), "Gagal baca posisi")
		}
		posOut := make([]map[string]any, 0, len(positions))
		for i := range positions {
			p := positions[i]
			if !watched[strings.ToUpper(strings.TrimSpace(p.Symbol))] {
				continue
			}
			item := map[string]any{
				"position_id":      p.ID,
				"source_signal_id": p.SourceSignalID,
				"symbol":           p.Symbol,
				"strategy_version": p.StrategyVersion,
				"direction":        p.Direction,
				"lot_size":         p.LotSize,
				"open_price":       p.OpenPrice,
				"stop_loss":        p.StopLoss,
				"take_profit":      p.TakeProfit,
				"exit_price":       p.ExitPrice,
				"profit_loss":      p.ProfitLoss,
				"outcome_r":        p.OutcomeR,
				"status_label":     formatPositionStatus(p.Status),
				"account_mode":     formatAccountMode(p.IsDryRun),
				"opened_at_iso":    p.OpenedAt.UTC().Format(time.RFC3339),
				"opened_at_wib":    formatWIB(p.OpenedAt),
			}
			if p.ClosedAt != nil {
				item["closed_at_iso"] = p.ClosedAt.UTC().Format(time.RFC3339)
				item["closed_at_wib"] = formatWIB(*p.ClosedAt)
			}
			posOut = append(posOut, item)
		}
		out["positions"] = posOut
		totalCount += len(posOut)
	}

	if status == "" || status == "SKIPPED" {
		skipped, err := deps.Journal.ListSkipped(ctx, userID, filter, 0, limit)
		if err == nil {
			skipOut := make([]map[string]any, 0, len(skipped))
			for i := range skipped {
				u := skipped[i]
				if len(watched) == 0 {
					continue
				}
				if sym == "" && deps.SignalByID != nil {
					if sig, sErr := deps.SignalByID.FindSignal(ctx, u.SignalID); sErr == nil && sig != nil {
						if !watched[strings.ToUpper(strings.TrimSpace(sig.Symbol))] {
							continue
						}
					}
				}
				item := map[string]any{
					"signal_id":        u.SignalID,
					"status_label":     formatUserSignalStatus(u.Status),
					"reject_reason":    u.RejectReason,
					"simulation_label": formatSimulationLabel(u.EvalStatus, u.EvalRLower),
					"note_context":     "Hasil simulasi hanya pantauan harga (bukan PnL akun).",
				}
				if u.EvalStatus != "" {
					item["eval_price"] = u.EvalPrice
					if u.EvalNote != "" {
						item["eval_note"] = u.EvalNote
					}
				}
				if u.PublishedAt != nil {
					item["published_at_wib"] = formatWIB(*u.PublishedAt)
				}
				if u.EvalEntryAt != nil {
					item["eval_entry_at_wib"] = formatWIB(*u.EvalEntryAt)
				}
				if u.EvalAt != nil {
					item["eval_at_wib"] = formatWIB(*u.EvalAt)
				}
				skipOut = append(skipOut, item)
			}
			out["skipped_simulations"] = skipOut
			totalCount += len(skipOut)
		}
	}

	return toolOK(out, fmt.Sprintf("%d catatan jurnal dibaca", totalCount))
}

func execInspectTradeCandles(ctx context.Context, deps ToolDeps, userID, rawArgs string) ToolExecResult {
	var in struct {
		Symbol    string `json:"symbol"`
		Timeframe string `json:"timeframe"`
		FromISO   string `json:"from_iso"`
		ToISO     string `json:"to_iso"`
		Limit     int    `json:"limit"`
	}
	if err := json.Unmarshal([]byte(rawArgs), &in); err != nil {
		return toolErr("BAD_ARGS", "Format argumen tidak valid.", "Argumen tidak sah")
	}

	sym := resolveSymbolHint(ctx, deps, in.Symbol)
	tf := strings.ToUpper(strings.TrimSpace(in.Timeframe))
	if sym == "" || market.MapResolution(tf) == "" {
		return toolErr("BAD_ARGS", "Simbol atau timeframe tidak valid.", "Parameter tidak sah")
	}

	if denied, _ := requireWatchedSymbol(ctx, deps, userID, sym); denied != nil {
		return *denied
	}

	if deps.Candles == nil {
		return toolOK(map[string]any{
			"available": false,
			"reason":    "Penyedia candle pasar tidak aktif.",
		}, "Feed candle tidak aktif")
	}

	feed := ""
	if deps.PairMeta != nil {
		if pair, err := deps.PairMeta.FindPairBySymbol(ctx, sym); err == nil && pair != nil {
			sym = pair.Symbol
			feed = pair.FeedSource
		}
	}

	candles, usedFeed, err := deps.Candles.Candles(ctx, sym, feed, tf, 300)
	if err != nil || len(candles) == 0 {
		reason := "Data candle belum tersedia dari feed pasar."
		if err != nil {
			reason = fmt.Sprintf("Gagal mengambil candle: %v", err)
		}
		return toolOK(map[string]any{
			"available": false,
			"symbol":    sym,
			"timeframe": tf,
			"reason":    reason,
		}, "Candle tidak tersedia")
	}

	var fromUnix, toUnix int64
	if t, err := parseFlexibleTime(in.FromISO); err == nil {
		fromUnix = t.Unix()
	}
	if t, err := parseFlexibleTime(in.ToISO); err == nil {
		toUnix = t.Unix()
	}

	filtered := make([]market.Candle, 0, len(candles))
	for _, c := range candles {
		if fromUnix > 0 && c.Time < fromUnix {
			continue
		}
		if toUnix > 0 && c.Time > toUnix {
			continue
		}
		filtered = append(filtered, c)
	}
	if len(filtered) == 0 && (fromUnix > 0 || toUnix > 0) {
		return toolOK(map[string]any{
			"available":     false,
			"symbol":        sym,
			"timeframe":     tf,
			"feed":          usedFeed,
			"oldest_candle": formatWIB(time.Unix(candles[0].Time, 0).UTC()),
			"newest_candle": formatWIB(time.Unix(candles[len(candles)-1].Time, 0).UTC()),
			"reason":        "Rentang waktu yang diminta sudah lebih lama dari jendela 300 candle terakhir yang tersedia di feed.",
		}, "Rentang candle di luar jendela")
	}

	maxOut := clampLimit(in.Limit, 40, 80)
	if len(filtered) > maxOut {
		filtered = filtered[len(filtered)-maxOut:]
	}

	rows := make([]map[string]any, 0, len(filtered))
	for _, c := range filtered {
		ts := time.Unix(c.Time, 0).UTC()
		rows = append(rows, map[string]any{
			"wib":         formatWIB(ts),
			"ny":          formatNY(ts),
			"candle_type": candleType(c.Open, c.Close),
			"open":        c.Open,
			"high":        c.High,
			"low":         c.Low,
			"close":       c.Close,
		})
	}

	return toolOK(map[string]any{
		"available": true,
		"symbol":    sym,
		"timeframe": tf,
		"feed":      usedFeed,
		"count":     len(rows),
		"candles":   rows,
	}, fmt.Sprintf("%d candle %s %s dimuat", len(rows), sym, tf))
}

func execGetWatchlistAndQuotas(ctx context.Context, deps ToolDeps, userID string) ToolExecResult {
	now := time.Now().UTC()
	if deps.Clock != nil {
		now = deps.Clock()
	}

	var subs []dto.SubscriptionResponse
	if deps.Accounts != nil {
		if list, err := deps.Accounts.ListSubscriptions(ctx, userID); err == nil {
			subs = list
		}
	}
	var accounts []dto.AccountResponse
	if deps.Accounts != nil {
		if list, err := deps.Accounts.List(ctx, userID); err == nil {
			accounts = list
		}
	}

	tier := "free"
	if deps.Users != nil {
		if u, err := deps.Users.FindByID(ctx, userID); err == nil && u != nil {
			switch {
			case u.TrialExpiresAt != nil && now.Before(*u.TrialExpiresAt):
				tier = model.TierTrial
			case u.TierExpiresAt != nil && now.After(*u.TierExpiresAt):
				tier = "free"
			case u.Tier != "":
				tier = u.Tier
			}
		}
	}

	symbolLimit := 1
	switch tier {
	case "basic":
		symbolLimit = 6
	case "plus", "trial":
		symbolLimit = 12
	case "ultimate":
		symbolLimit = 15
	case "pioneer":
		symbolLimit = 20
	}
	if deps.Features != nil {
		raw := deps.Features.Feature(ctx, tier, model.FeatureMaxSymbols, strconv.Itoa(symbolLimit))
		if v, err := strconv.Atoi(strings.TrimSpace(raw)); err == nil && v > 0 {
			symbolLimit = v
		}
	}

	activeSymbols := make([]string, 0, len(subs))
	seen := make(map[string]bool)
	for _, s := range subs {
		if s.IsActive && !seen[s.Symbol] {
			seen[s.Symbol] = true
			activeSymbols = append(activeSymbols, s.Symbol)
		}
	}

	var daily *model.DailySummary
	if deps.Quota != nil {
		if d, err := deps.Quota.FindDailySummary(ctx, userID, timezone.DayKey(now)); err == nil {
			daily = d
		}
	}

	maxTrades := deps.MaxDailyTrades
	if maxTrades <= 0 {
		maxTrades = 2
	}
	dailyMap := map[string]any{
		"day_wib":      timezone.DayKey(now),
		"total_trades": 0,
		"max_trades":   maxTrades,
		"locked":       false,
	}
	if daily != nil {
		dailyMap["total_trades"] = daily.TotalTrades
		dailyMap["win_count"] = daily.WinCount
		dailyMap["loss_count"] = daily.LossCount
		dailyMap["locked"] = daily.LockedAt != nil
		if daily.LockReason != "" {
			dailyMap["lock_reason"] = daily.LockReason
		}
	}

	accOut := make([]map[string]any, 0, len(accounts))
	for _, a := range accounts {
		accOut = append(accOut, map[string]any{
			"label":       a.Label,
			"broker_type": a.BrokerType,
			"mode":        a.Mode,
			"is_active":   a.IsActive,
			"risk_pct":    a.RiskPercent,
		})
	}

	return toolOK(map[string]any{
		"tier":              tier,
		"watchlist":         activeSymbols,
		"watchlist_count":   len(activeSymbols),
		"watchlist_limit":   symbolLimit,
		"accounts":          accOut,
		"daily_trade_quota": dailyMap,
	}, fmt.Sprintf("%d/%d pair dipantau", len(activeSymbols), symbolLimit))
}

func execGetAvailablePairs(ctx context.Context, deps ToolDeps, rawArgs string) ToolExecResult {
	if deps.Pairs == nil {
		return toolErr("UNAVAILABLE", "Katalog pair tidak tersedia.", "Katalog tidak tersedia")
	}
	var in struct {
		Search string `json:"search"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &in)
	needle := strings.ToUpper(strings.TrimSpace(in.Search))

	cat, err := deps.Pairs.Catalog(ctx)
	if err != nil {
		return toolErr("QUERY_FAILED", err.Error(), "Gagal baca katalog")
	}

	pairs := make([]map[string]string, 0)
	for _, c := range cat.Categories {
		for _, g := range c.Groups {
			for _, p := range g.Pairs {
				if needle != "" && !strings.Contains(strings.ToUpper(p.Symbol+" "+p.DisplayName), needle) {
					continue
				}
				catLabel := c.Label
				if g.Label != "" {
					catLabel = c.Label + " / " + g.Label
				}
				pairs = append(pairs, map[string]string{
					"symbol":       p.Symbol,
					"display_name": p.DisplayName,
					"category":     catLabel,
				})
			}
		}
	}

	return toolOK(map[string]any{
		"pairs": pairs,
		"count": len(pairs),
	}, fmt.Sprintf("%d pair aktif", len(pairs)))
}

func execSubscribePair(ctx context.Context, deps ToolDeps, userID, rawArgs string) ToolExecResult {
	if deps.Accounts == nil {
		return toolErr("UNAVAILABLE", "Layanan langganan tidak tersedia.", "Gagal menambah pair")
	}
	var in struct {
		Symbol string `json:"symbol"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &in)
	sym := resolveSymbolHint(ctx, deps, in.Symbol)
	if sym == "" {
		return toolErr("BAD_ARGS", "Nama simbol wajib diisi.", "Simbol kosong")
	}

	// Cek apakah sudah aktif supaya bisa memberi pesan yang tepat (idempoten).
	existing, err := deps.Accounts.ListSubscriptions(ctx, userID)
	if err == nil {
		for _, s := range existing {
			if s.IsActive && strings.EqualFold(s.Symbol, sym) {
				return toolOK(map[string]any{
					"status":  "already_subscribed",
					"symbol":  s.Symbol,
					"message": fmt.Sprintf("%s sudah ada di daftar pantau Anda.", s.Symbol),
				}, fmt.Sprintf("%s sudah dipantau", s.Symbol))
			}
		}
	}

	sub, err := deps.Accounts.Subscribe(ctx, userID, dto.CreateSubscriptionRequest{Symbol: sym})
	if err != nil {
		switch {
		case errors.Is(err, apperror.ErrForbidden):
			return toolErr("LIMIT_OR_FORBIDDEN", err.Error(), "Kuota pantauan penuh")
		case errors.Is(err, apperror.ErrNotFound), errors.Is(err, apperror.ErrBadRequest):
			return toolErr("INVALID_SYMBOL", err.Error(), "Simbol tidak tersedia")
		default:
			return toolErr("SUBSCRIBE_FAILED", err.Error(), "Gagal menambah pantauan")
		}
	}

	res := toolOK(map[string]any{
		"status":  "subscribed",
		"symbol":  sub.Symbol,
		"message": fmt.Sprintf("%s berhasil ditambahkan ke daftar pantau.", sub.Symbol),
	}, fmt.Sprintf("%s ditambahkan ke pantauan", sub.Symbol))
	res.Action = &ActionAppliedEvent{
		Kind:   "subscription_added",
		Symbol: sub.Symbol,
	}
	return res
}

func execUnsubscribePair(ctx context.Context, deps ToolDeps, userID, rawArgs string) ToolExecResult {
	if deps.Accounts == nil {
		return toolErr("UNAVAILABLE", "Layanan langganan tidak tersedia.", "Gagal menghapus pair")
	}
	var in struct {
		Symbol string `json:"symbol"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &in)
	sym := resolveSymbolHint(ctx, deps, in.Symbol)
	if sym == "" {
		return toolErr("BAD_ARGS", "Nama simbol wajib diisi.", "Simbol kosong")
	}

	existing, err := deps.Accounts.ListSubscriptions(ctx, userID)
	if err != nil {
		return toolErr("QUERY_FAILED", err.Error(), "Gagal memeriksa pantauan")
	}
	var target *dto.SubscriptionResponse
	for i := range existing {
		if existing[i].IsActive && strings.EqualFold(existing[i].Symbol, sym) {
			target = &existing[i]
			break
		}
	}
	if target == nil {
		return toolOK(map[string]any{
			"status":  "not_subscribed",
			"symbol":  sym,
			"message": fmt.Sprintf("%s memang belum ada di daftar pantau Anda.", sym),
		}, fmt.Sprintf("%s belum dipantau", sym))
	}

	if err := deps.Accounts.Unsubscribe(ctx, userID, target.ID); err != nil {
		return toolErr("UNSUBSCRIBE_FAILED", err.Error(), "Gagal menghapus pantauan")
	}

	res := toolOK(map[string]any{
		"status":  "unsubscribed",
		"symbol":  target.Symbol,
		"message": fmt.Sprintf("%s berhasil dihapus dari daftar pantau.", target.Symbol),
	}, fmt.Sprintf("%s dihapus dari pantauan", target.Symbol))
	res.Action = &ActionAppliedEvent{
		Kind:   "subscription_removed",
		Symbol: target.Symbol,
	}
	return res
}

func toolOK(data any, summary string) ToolExecResult {
	b, _ := json.Marshal(data)
	return ToolExecResult{
		OutputJSON: string(b),
		OK:         true,
		Summary:    summary,
	}
}

func toolErr(code, message, summary string) ToolExecResult {
	b, _ := json.Marshal(map[string]any{
		"error":   code,
		"message": message,
	})
	return ToolExecResult{
		OutputJSON: string(b),
		OK:         false,
		Summary:    summary,
	}
}

func clampLimit(v, def, max int) int {
	if v <= 0 {
		return def
	}
	if v > max {
		return max
	}
	return v
}

func formatWIB(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.In(timezone.WIB).Format("02 Jan 2006 15:04 WIB")
}

func formatNY(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.In(timezone.NY).Format("02 Jan 2006 15:04 NY")
}

func candleType(open, closePrice float64) string {
	switch {
	case closePrice > open:
		return "bullish"
	case closePrice < open:
		return "bearish"
	default:
		return "doji"
	}
}

func formatPositionStatus(status string) string {
	switch strings.ToUpper(strings.TrimSpace(status)) {
	case "OPEN":
		return "Posisi sedang berjalan"
	case "CLOSED_TP":
		return "Target TP tercapai"
	case "CLOSED_SL":
		return "Stop Loss tersentuh"
	case "CLOSED_MANUAL":
		return "Ditutup manual"
	default:
		if status == "" {
			return "Tidak diketahui"
		}
		return status
	}
}

func formatAccountMode(isDryRun bool) string {
	if isDryRun {
		return "Simulasi (Dry-Run)"
	}
	return "Akun Live"
}

func formatSimulationLabel(status string, rLower float64) string {
	switch strings.ToUpper(strings.TrimSpace(status)) {
	case "":
		return "Belum dievaluasi"
	case "TP":
		if rLower != 0 {
			return fmt.Sprintf("Target TP tercapai (simulasi %+.2fR)", rLower)
		}
		return "Target TP tercapai (simulasi)"
	case "SL":
		if rLower != 0 {
			return fmt.Sprintf("Stop Loss tersentuh (simulasi %+.2fR)", rLower)
		}
		return "Stop Loss tersentuh (simulasi -1.00R)"
	case "NO_ENTRY":
		return "Harga tidak menyentuh titik entry"
	case "RUNNING":
		return "Simulasi sedang berjalan"
	case "PENDING":
		return "Menunggu pemantauan harga"
	case "UNKNOWN":
		return "Data candle sudah tidak tersedia"
	default:
		return "Belum dievaluasi"
	}
}

func formatUserSignalStatus(status string) string {
	switch strings.ToUpper(strings.TrimSpace(status)) {
	case "REJECTED":
		return "Ditolak aturan akun/risiko"
	case "SKIPPED":
		return "Dilewati"
	case "EXPIRED":
		return "Kedaluwarsa sebelum tersentuh"
	case "FAILED":
		return "Gagal dikirim ke broker"
	case "EXECUTED":
		return "Tereksekusi"
	case "RECEIVED", "PENDING":
		return "Menunggu eksekusi"
	default:
		if status == "" {
			return "Tidak diketahui"
		}
		return status
	}
}

func parseFlexibleTime(raw string) (time.Time, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return time.Time{}, errors.New("empty")
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339, "2006-01-02 15:04:05", "2006-01-02"} {
		if t, err := time.Parse(layout, raw); err == nil {
			return t.UTC(), nil
		}
	}
	return time.Time{}, fmt.Errorf("waktu tidak dikenali: %q", raw)
}

func parseBacktestDate(raw string, endOfDay bool) (time.Time, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return time.Time{}, errors.New("tanggal kosong")
	}
	// Format tanggal murni YYYY-MM-DD diinterpretasikan dalam WIB agar selaras
	// dengan cutoff 00:00 WIB (endOfDay = 23:59:59 WIB masih <= 00:00 WIB esok).
	if len(raw) == 10 {
		if d, err := time.ParseInLocation("2006-01-02", raw, timezone.WIB); err == nil {
			if endOfDay {
				d = d.Add(23*time.Hour + 59*time.Minute + 59*time.Second)
			}
			return d.UTC(), nil
		}
	}
	return parseFlexibleTime(raw)
}

func execGetBacktestSummary(ctx context.Context, deps ToolDeps, userID, rawArgs string) ToolExecResult {
	if denied := requireBacktestTier(ctx, deps, userID); denied != nil {
		return *denied
	}
	if deps.Backtest == nil {
		return toolErr("UNAVAILABLE", "Layanan backtest tidak tersedia.", "Backtest tidak tersedia")
	}

	var in struct {
		RunID  string `json:"run_id"`
		Symbol string `json:"symbol"`
		Limit  int    `json:"limit"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &in)
	limit := clampLimit(in.Limit, 5, 10)

	if runID := strings.TrimSpace(in.RunID); runID != "" {
		detail, err := deps.Backtest.Ambil(ctx, userID, runID)
		if err != nil {
			return toolErr("NOT_FOUND", "Hasil backtest tidak ditemukan.", "Backtest tidak ditemukan")
		}
		if denied, _ := requireWatchedSymbol(ctx, deps, userID, detail.Symbol); denied != nil {
			return *denied
		}
		trades, _, _ := deps.Backtest.TradeDaftar(ctx, userID, runID, 100, 0)
		return toolOK(map[string]any{
			"run":          summarizeBacktestRun(&detail.BacktestRunResponse),
			"loss_pattern": summarizeBacktestTrades(trades),
		}, fmt.Sprintf("Ringkasan backtest %s (%s→%s)", detail.Symbol, detail.HTF, detail.LTF))
	}

	targetSym := resolveSymbolHint(ctx, deps, in.Symbol)
	var watched map[string]bool
	if targetSym != "" {
		var denied *ToolExecResult
		denied, watched = requireWatchedSymbol(ctx, deps, userID, targetSym)
		if denied != nil {
			return *denied
		}
	} else {
		var wErr error
		watched, wErr = watchedSymbolSet(ctx, deps, userID)
		if wErr != nil {
			return toolErr("QUERY_FAILED", "Gagal memeriksa daftar pantau Anda.", "Gagal cek watchlist")
		}
	}

	runs, _, err := deps.Backtest.Riwayat(ctx, userID, 30, 0)
	if err != nil {
		return toolErr("QUERY_FAILED", err.Error(), "Gagal baca riwayat backtest")
	}

	out := make([]map[string]any, 0, limit)
	for i := range runs {
		r := runs[i]
		sym := strings.ToUpper(strings.TrimSpace(r.Symbol))
		if !watched[sym] {
			continue
		}
		if targetSym != "" && sym != targetSym {
			continue
		}
		item := summarizeBacktestRun(&r)
		if r.Status == model.BacktestStatusDone && len(out) < 3 {
			if trades, _, tErr := deps.Backtest.TradeDaftar(ctx, userID, r.ID, 100, 0); tErr == nil && len(trades) > 0 {
				item["loss_pattern"] = summarizeBacktestTrades(trades)
			}
		}
		out = append(out, item)
		if len(out) >= limit {
			break
		}
	}

	return toolOK(map[string]any{
		"runs":  out,
		"count": len(out),
	}, fmt.Sprintf("%d riwayat backtest dibaca", len(out)))
}

func execRunBacktest(ctx context.Context, deps ToolDeps, userID, rawArgs string) ToolExecResult {
	var in struct {
		Symbol      string  `json:"symbol"`
		HTF         string  `json:"htf"`
		LTF         string  `json:"ltf"`
		FromDate    string  `json:"from_date"`
		ToDate      string  `json:"to_date"`
		Equity      float64 `json:"equity"`
		RiskPercent float64 `json:"risk_percent"`
	}
	if err := json.Unmarshal([]byte(rawArgs), &in); err != nil {
		return toolErr("BAD_ARGS", "Format argumen backtest tidak valid.", "Argumen tidak sah")
	}

	sym := resolveSymbolHint(ctx, deps, in.Symbol)
	if sym == "" || strings.TrimSpace(in.HTF) == "" || strings.TrimSpace(in.LTF) == "" {
		return toolErr("BAD_ARGS", "Simbol, HTF, dan LTF wajib diisi.", "Parameter tidak lengkap")
	}

	// Guard watchlist keras berlaku lintas semua tier (bahkan sebelum cek kuota).
	if denied, _ := requireWatchedSymbol(ctx, deps, userID, sym); denied != nil {
		return *denied
	}
	if denied := requireBacktestTier(ctx, deps, userID); denied != nil {
		return *denied
	}
	if deps.Backtest == nil {
		return toolErr("UNAVAILABLE", "Layanan backtest tidak tersedia.", "Backtest tidak tersedia")
	}

	dari, err := parseBacktestDate(in.FromDate, false)
	if err != nil {
		return toolErr("BAD_ARGS", "Format tanggal mulai (from_date) tidak valid. Gunakan YYYY-MM-DD.", "Tanggal mulai tidak sah")
	}
	sampai, err := parseBacktestDate(in.ToDate, true)
	if err != nil {
		return toolErr("BAD_ARGS", "Format tanggal akhir (to_date) tidak valid. Gunakan YYYY-MM-DD.", "Tanggal akhir tidak sah")
	}

	created, err := deps.Backtest.Buat(ctx, userID, dto.BacktestCreateRequest{
		Symbol: sym,
		HTF:    strings.ToUpper(strings.TrimSpace(in.HTF)),
		LTF:    strings.ToUpper(strings.TrimSpace(in.LTF)),
		Dari:   dari.Unix(),
		Sampai: sampai.Unix(),
		Equity: in.Equity,
		Risk:   in.RiskPercent,
	})
	if err != nil {
		switch {
		case errors.Is(err, apperror.ErrForbidden):
			return toolErr("FORBIDDEN", strings.TrimPrefix(err.Error(), apperror.ErrForbidden.Error()+": "), "Backtest khusus Plus+")
		case errors.Is(err, apperror.ErrTooManyRequests):
			return toolErr("QUOTA_EXCEEDED", strings.TrimPrefix(err.Error(), apperror.ErrTooManyRequests.Error()+": "), "Kuota backtest habis")
		case errors.Is(err, apperror.ErrConflict):
			return toolErr("CONFLICT", strings.TrimPrefix(err.Error(), apperror.ErrConflict.Error()+": "), "Backtest masih berjalan")
		default:
			return toolErr("BACKTEST_FAILED", err.Error(), "Gagal memulai backtest")
		}
	}

	if filled, hit, cacheErr := deps.Backtest.TryFillFromCache(ctx, userID, created.ID); cacheErr == nil && hit && filled != nil {
		trades, _, _ := deps.Backtest.TradeDaftar(ctx, userID, filled.ID, 100, 0)
		return toolOK(map[string]any{
			"run_id":       filled.ID,
			"status":       filled.Status,
			"cache_hit":    true,
			"run":          summarizeBacktestRun(filled),
			"loss_pattern": summarizeBacktestTrades(trades),
		}, fmt.Sprintf("Backtest %s selesai instan dari cache", sym))
	}

	return toolOK(map[string]any{
		"run_id":    created.ID,
		"status":    created.Status,
		"cache_hit": false,
		"symbol":    created.Symbol,
		"htf":       created.HTF,
		"ltf":       created.LTF,
		"from_wib":  formatWIB(time.Unix(created.Dari, 0).UTC()),
		"to_wib":    formatWIB(time.Unix(created.Sampai, 0).UTC()),
		"note":      "Backtest sedang diproses di antrean latar. Pengguna dapat melihat hasilnya di halaman Backtest atau meminta rangkuman beberapa saat lagi.",
	}, fmt.Sprintf("Backtest %s masuk antrean", sym))
}

func summarizeBacktestRun(r *dto.BacktestRunResponse) map[string]any {
	return map[string]any{
		"run_id":        r.ID,
		"symbol":        r.Symbol,
		"htf":           r.HTF,
		"ltf":           r.LTF,
		"status":        r.Status,
		"cache_hit":     r.CacheHit,
		"from_wib":      formatWIB(time.Unix(r.Dari, 0).UTC()),
		"to_wib":        formatWIB(time.Unix(r.Sampai, 0).UTC()),
		"equity":        r.Equity,
		"risk_percent":  r.Risk,
		"total_trades":  r.Statistik.TotalTrade,
		"wins":          r.Statistik.Menang,
		"losses":        r.Statistik.Kalah,
		"expired":       r.Statistik.Kedaluwarsa,
		"win_rate_pct":  r.Statistik.WinRate * 100,
		"total_r":       r.Statistik.TotalR,
		"max_dd_pct":    r.Statistik.MaksDrawdown * 100,
		"profit_factor": r.Statistik.ProfitFactor,
		"equity_end":    r.Statistik.EkuitasAkhir,
	}
}

func summarizeBacktestTrades(trades []dto.BacktestTradeDTO) map[string]any {
	buyWins, buyLosses, sellWins, sellLosses, maxLossStreak, curLossStreak := 0, 0, 0, 0, 0, 0
	for _, tr := range trades {
		dir := strings.ToUpper(strings.TrimSpace(tr.Arah))
		out := strings.ToUpper(strings.TrimSpace(tr.Hasil))
		switch out {
		case "TP":
			curLossStreak = 0
			if dir == "BUY" {
				buyWins++
			} else {
				sellWins++
			}
		case "SL":
			curLossStreak++
			if curLossStreak > maxLossStreak {
				maxLossStreak = curLossStreak
			}
			if dir == "BUY" {
				buyLosses++
			} else {
				sellLosses++
			}
		}
	}
	return map[string]any{
		"sample_trades":   len(trades),
		"buy_wins":        buyWins,
		"buy_losses":      buyLosses,
		"sell_wins":       sellWins,
		"sell_losses":     sellLosses,
		"max_loss_streak": maxLossStreak,
	}
}
