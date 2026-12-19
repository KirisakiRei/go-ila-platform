package discordbot

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"ila/backend/internal/assistant"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/timezone"
)

type fakeRangeSignalRepo struct {
	rows      []repository.DiscordBroadcastView
	rangeHits atomic.Int32
	lastStart string
	lastEnd   string
	rangeErr  error
	delay     time.Duration
}

func (f *fakeRangeSignalRepo) FindSignalByBroadcastMessageID(_ context.Context, _ string) (*model.Signal, error) {
	return nil, nil
}
func (f *fakeRangeSignalRepo) ListRecent(_ context.Context, _ int) ([]repository.DiscordBroadcastView, error) {
	return f.rows, nil
}
func (f *fakeRangeSignalRepo) ListForRecapDateRange(_ context.Context, startDateWIB, endDateWIB string) ([]repository.DiscordBroadcastView, error) {
	if f.delay > 0 {
		time.Sleep(f.delay)
	}
	f.rangeHits.Add(1)
	f.lastStart = startDateWIB
	f.lastEnd = endDateWIB
	if f.rangeErr != nil {
		return nil, f.rangeErr
	}
	var out []repository.DiscordBroadcastView
	for _, r := range f.rows {
		if r.SentDate >= startDateWIB && r.SentDate <= endDateWIB {
			out = append(out, r)
		}
	}
	return out, nil
}

func TestResolveRecapDateRange(t *testing.T) {
	// Sabtu 2026-12-19 10:00 UTC (17:00 WIB, 05:00 NY -> TradingDayKey = 2026-12-19)
	now := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)

	cases := []struct {
		name        string
		args        recapRangeArgs
		wantPeriod  string
		wantStart   string
		wantEnd     string
		wantClamped bool
	}{
		{
			name:       "default weekly minggu berjalan (Senin-Minggu)",
			args:       recapRangeArgs{},
			wantPeriod: "weekly", wantStart: "2026-12-14", wantEnd: "2026-12-20",
		},
		{
			name:       "weekly offset -1 minggu lalu",
			args:       recapRangeArgs{Period: "weekly", Offset: -1},
			wantPeriod: "weekly", wantStart: "2026-12-07", wantEnd: "2026-12-13",
		},
		{
			name:       "daily hari ini",
			args:       recapRangeArgs{Period: "daily"},
			wantPeriod: "daily", wantStart: "2026-12-19", wantEnd: "2026-12-19",
		},
		{
			name:       "daily offset -1 kemarin",
			args:       recapRangeArgs{Period: "daily", Offset: -1},
			wantPeriod: "daily", wantStart: "2026-12-18", wantEnd: "2026-12-18",
		},
		{
			name:       "daily tanggal eksplisit tanpa period",
			args:       recapRangeArgs{Date: "2026-12-15"},
			wantPeriod: "daily", wantStart: "2026-12-15", wantEnd: "2026-12-15",
		},
		{
			name:       "monthly bulan berjalan",
			args:       recapRangeArgs{Period: "monthly"},
			wantPeriod: "monthly", wantStart: "2026-12-01", wantEnd: "2026-12-31",
		},
		{
			name:       "monthly offset -1 bulan lalu",
			args:       recapRangeArgs{Period: "monthly", Offset: -1},
			wantPeriod: "monthly", wantStart: "2026-11-01", wantEnd: "2026-11-30",
		},
		{
			name:       "month eksplisit YYYY-MM",
			args:       recapRangeArgs{Month: "2026-02"},
			wantPeriod: "monthly", wantStart: "2026-02-01", wantEnd: "2026-02-28",
		},
		{
			name:       "custom terbalik otomatis ditukar",
			args:       recapRangeArgs{DateFrom: "2026-12-18", DateTo: "2026-12-10"},
			wantPeriod: "custom", wantStart: "2026-12-10", wantEnd: "2026-12-18",
		},
		{
			name:        "custom melebihi 93 hari di-clamp",
			args:        recapRangeArgs{DateFrom: "2026-01-01", DateTo: "2026-12-19"},
			wantPeriod:  "custom",
			wantStart:   "2026-09-18",
			wantEnd:     "2026-12-19",
			wantClamped: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			p, s, e, cl := resolveRecapDateRange(now, tc.args)
			if p != tc.wantPeriod || s != tc.wantStart || e != tc.wantEnd || cl != tc.wantClamped {
				t.Fatalf("got (%s, %s..%s, clamped=%v) want (%s, %s..%s, clamped=%v)",
					p, s, e, cl, tc.wantPeriod, tc.wantStart, tc.wantEnd, tc.wantClamped)
			}
		})
	}
}

func TestToolGetSignalsRecap_WeeklyMonthlyDetailsAndCache(t *testing.T) {
	now := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
	repo := &fakeRangeSignalRepo{
		rows: []repository.DiscordBroadcastView{
			{SignalID: "old", DailySeq: 1, SentDate: "2026-12-08", SentAt: time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC), Symbol: "EURUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", EvalStatus: "TP", EvalRLower: 2.0},
			{SignalID: "w1", DailySeq: 1, SentDate: "2026-12-15", SentAt: time.Date(2026, 12, 15, 9, 0, 0, 0, time.UTC), Symbol: "XAUUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", EvalStatus: "SL", EvalRLower: -1.0},
			{SignalID: "w2", DailySeq: 2, SentDate: "2026-12-15", SentAt: time.Date(2026, 12, 15, 13, 0, 0, 0, time.UTC), Symbol: "BTCUSDT", Direction: "SELL", Htf: "H1", Ltf: "M5", EvalStatus: "SL", EvalRLower: -1.0},
			{SignalID: "w3", DailySeq: 1, SentDate: "2026-12-17", SentAt: time.Date(2026, 12, 17, 10, 0, 0, 0, time.UTC), Symbol: "XAUUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", EvalStatus: "TP", EvalRLower: 3.0},
			{SignalID: "w4", DailySeq: 1, SentDate: "2026-12-18", SentAt: time.Date(2026, 12, 18, 11, 0, 0, 0, time.UTC), Symbol: "XAUUSD", Direction: "SELL", Htf: "H4", Ltf: "M15", EvalStatus: "", OutcomeStatus: "RUNNING"},
		},
	}

	exec := newDiscordToolExecutor(repo, nil, nil, timezone.WIB, func() time.Time { return now })

	// 1. Weekly summary tanpa details
	res := exec.Execute(context.Background(), "get_signals_recap", `{"period":"weekly"}`)
	if !res.OK {
		t.Fatalf("tool gagal: %s", res.ErrMsg)
	}
	var out map[string]any
	if err := json.Unmarshal([]byte(res.OutputJSON), &out); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if out["source"] != "db_range" || out["date_from"] != "2026-12-14" || out["date_to"] != "2026-12-20" {
		t.Fatalf("metadata weekly salah: %+v", out)
	}
	if _, hasCalls := out["calls"]; hasCalls {
		t.Fatalf("include_details=false tidak boleh menyertakan array calls")
	}
	sum := out["summary"].(map[string]any)
	if sum["total_calls"] != float64(4) || sum["tp"] != float64(1) || sum["sl"] != float64(2) || sum["running"] != float64(1) || sum["net_r"] != float64(1) {
		t.Fatalf("summary weekly salah: %+v", sum)
	}
	if sum["winrate_pct"] != float64(33.3) {
		t.Fatalf("winrate_pct diharapkan 33.3, dapat %v", sum["winrate_pct"])
	}
	daily := out["daily_breakdown"].([]any)
	if len(daily) != 3 {
		t.Fatalf("daily_breakdown harus 3 hari aktif, dapat %d", len(daily))
	}

	// 2. Panggilan kedua pada rentang sama dengan filter symbol & include_details -> cache hit!
	res2 := exec.Execute(context.Background(), "get_signals_recap", `{"period":"weekly","symbol":"XAUUSD","include_details":true}`)
	if !res2.OK || !res2.CacheHit {
		t.Fatalf("panggilan kedua pada rentang sama harus cache hit: ok=%v hit=%v", res2.OK, res2.CacheHit)
	}
	if repo.rangeHits.Load() != 1 {
		t.Fatalf("ListForRecapDateRange seharusnya cuma dipanggil 1x karena cache, dapat %d", repo.rangeHits.Load())
	}
	var out2 map[string]any
	_ = json.Unmarshal([]byte(res2.OutputJSON), &out2)
	calls := out2["calls"].([]any)
	if len(calls) != 3 {
		t.Fatalf("filter XAUUSD harus 3 call, dapat %d", len(calls))
	}

	// 3. Monthly mencakup sinyal tanggal 8 Des juga (total 5)
	res3 := exec.Execute(context.Background(), "get_signals_recap", `{"period":"monthly"}`)
	if !res3.OK {
		t.Fatalf("monthly gagal: %s", res3.ErrMsg)
	}
	var out3 map[string]any
	_ = json.Unmarshal([]byte(res3.OutputJSON), &out3)
	sum3 := out3["summary"].(map[string]any)
	if sum3["total_calls"] != float64(5) || sum3["net_r"] != float64(3) {
		t.Fatalf("summary monthly salah: %+v", sum3)
	}
}

func TestToolGetSignalsRecap_DetailTruncationAndFallbackRepo(t *testing.T) {
	now := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
	rows := make([]repository.DiscordBroadcastView, 0, 35)
	for i := 1; i <= 35; i++ {
		rows = append(rows, repository.DiscordBroadcastView{
			SignalID:   fmt.Sprintf("sig-%02d", i),
			DailySeq:   i,
			SentDate:   "2026-12-18",
			SentAt:     time.Date(2026, 12, 18, 1, i, 0, 0, time.UTC),
			Symbol:     "XAUUSD",
			Direction:  "BUY",
			Htf:        "H4",
			Ltf:        "M15",
			EvalStatus: "TP",
			EvalRLower: 2.0,
		})
	}

	// Pakai multiDateSignalRepo yang hanya implement SignalLookup (bukan SignalRecapRangeLookup).
	exec := newDiscordToolExecutor(&multiDateSignalRepo{rows: rows}, nil, nil, timezone.WIB, func() time.Time { return now })
	res := exec.Execute(context.Background(), "get_signals_recap", `{"period":"daily","date":"2026-12-18","include_details":true}`)
	if !res.OK {
		t.Fatalf("fallback gagal: %s", res.ErrMsg)
	}
	var out map[string]any
	_ = json.Unmarshal([]byte(res.OutputJSON), &out)
	if out["source"] != "recent_fallback" {
		t.Fatalf("source harus recent_fallback, dapat %v", out["source"])
	}
	calls := out["calls"].([]any)
	if len(calls) != recapMaxDetailCalls || out["details_truncated"] != true {
		t.Fatalf("detail harus dipotong ke %d dengan details_truncated=true, dapat len=%d truncated=%v",
			recapMaxDetailCalls, len(calls), out["details_truncated"])
	}
}

func TestResponderV2_WeeklyPerfQuestionFinishesInTwoRounds(t *testing.T) {
	api := newRecordingDiscordAPI()
	repo := &fakeRangeSignalRepo{
		rows: []repository.DiscordBroadcastView{
			{SignalID: "w1", DailySeq: 1, SentDate: "2026-12-15", SentAt: time.Date(2026, 12, 15, 9, 0, 0, 0, time.UTC), Symbol: "XAUUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", EvalStatus: "SL", EvalRLower: -1.0},
			{SignalID: "w2", DailySeq: 1, SentDate: "2026-12-17", SentAt: time.Date(2026, 12, 17, 10, 0, 0, 0, time.UTC), Symbol: "XAUUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", EvalStatus: "TP", EvalRLower: 2.5},
		},
	}

	var calls atomic.Int32
	var sawRecapPayload bool
	llm := &scriptableToolLLM{
		completeFn: func(_ context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
			switch calls.Add(1) {
			case 1:
				return &assistant.ChatResult{
					FinishReason: "tool_calls",
					ToolCalls: []assistant.ToolCall{{
						ID:       "tc_recap",
						Type:     "function",
						Function: assistant.ToolCallFunction{Name: "get_signals_recap", Arguments: `{"period":"weekly"}`},
					}},
				}, nil
			default:
				for _, m := range req.Messages {
					if m.Role == "tool" && m.Name == "get_signals_recap" && strings.Contains(m.Content, `"daily_breakdown"`) && strings.Contains(m.Content, `"pair_breakdown"`) {
						sawRecapPayload = true
					}
				}
				return &assistant.ChatResult{
					FinishReason: "stop",
					Content:      "Minggu ini justru masih positif bro: 1 TP, 1 SL (winrate 50%), net +1.5R.",
				}, nil
			}
		},
	}

	r, err := NewResponder(api, repo, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), Config{
		AllowedChannels: []string{"ch-1"},
		ToolLLM:         llm,
		Model:           "deepseek/deepseek-v4.1-flash",
	})
	if err != nil {
		t.Fatalf("NewResponder: %v", err)
	}
	r.now = func() time.Time { return time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC) }

	r.HandleMessage(context.Background(), "bot-1", IncomingMessage{
		ID:             "m-weekly",
		ChannelID:      "ch-1",
		AuthorID:       "u-ryan",
		AuthorUsername: "sikepalabiru",
		Content:        "<@bot-1> gmn performa signal minggu ini menurutmu? Bad week ya?",
		Mentions:       []string{"bot-1"},
	})

	if calls.Load() != 2 {
		t.Fatalf("seharusnya selesai dalam 2 round (1 tool + 1 final), dapat %d round", calls.Load())
	}
	if !sawRecapPayload {
		t.Fatalf("hasil tool get_signals_recap tidak memuat daily_breakdown & pair_breakdown")
	}
	if !strings.Contains(api.repliesByID["m-weekly"], "+1.5R") {
		t.Fatalf("balasan tidak sesuai: %q", api.repliesByID["m-weekly"])
	}
}

func TestResolveRecapDateRange_EdgeCases(t *testing.T) {
	// Senin 2026-03-31 10:00 UTC -> uji monthly offset -1 (harus Feb 2026, bukan overflow Mar 3) & batas kabisat 2024-02.
	mar31 := time.Date(2026, 3, 31, 10, 0, 0, 0, time.UTC)
	p, s, e, cl := resolveRecapDateRange(mar31, recapRangeArgs{Period: "monthly", Offset: -1})
	if p != "monthly" || s != "2026-02-01" || e != "2026-02-28" || cl {
		t.Fatalf("monthly offset -1 dari 31 Mar gagal: got (%s, %s..%s, cl=%v)", p, s, e, cl)
	}

	// Tahun kabisat 2024-02
	p, s, e, _ = resolveRecapDateRange(mar31, recapRangeArgs{Month: "2024-02"})
	if p != "monthly" || s != "2024-02-01" || e != "2024-02-29" {
		t.Fatalf("bulan kabisat 2024-02 gagal: got (%s, %s..%s)", p, s, e)
	}

	// Minggu (Sunday 2026-12-20) -> Senin..Minggu harus 2026-12-14..2026-12-20
	sun := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	p, s, e, _ = resolveRecapDateRange(sun, recapRangeArgs{Period: "weekly"})
	if p != "weekly" || s != "2026-12-14" || e != "2026-12-20" {
		t.Fatalf("weekly pada hari Minggu salah: got (%s, %s..%s)", p, s, e)
	}

	// Offset di luar batas (-99 -> -12, +5 -> 0)
	_, sNeg, _, _ := resolveRecapDateRange(sun, recapRangeArgs{Period: "daily", Offset: -99})
	if sNeg != "2026-12-08" {
		t.Fatalf("offset -99 harus di-clamp ke -12 (2026-12-08), dapat %s", sNeg)
	}
	_, sPos, _, _ := resolveRecapDateRange(sun, recapRangeArgs{Period: "daily", Offset: 5})
	if sPos != "2026-12-20" {
		t.Fatalf("offset +5 harus di-clamp ke 0 (2026-12-20), dapat %s", sPos)
	}

	// Custom hanya date_from / hanya date_to / invalid keduanya
	p, s, e, _ = resolveRecapDateRange(sun, recapRangeArgs{DateFrom: "2026-12-15"})
	if p != "custom" || s != "2026-12-15" || e != "2026-12-15" {
		t.Fatalf("custom hanya date_from salah: (%s, %s..%s)", p, s, e)
	}
	p, s, e, _ = resolveRecapDateRange(sun, recapRangeArgs{Period: "custom", DateFrom: "bad", DateTo: "bad"})
	if p != "custom" || s != "2026-12-14" || e != "2026-12-20" {
		t.Fatalf("custom invalid harus fallback 7 hari terakhir: (%s, %s..%s)", p, s, e)
	}
}

func TestToolGetSignalsRecap_StatusParityAndRFallbacks(t *testing.T) {
	now := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
	repo := &fakeRangeSignalRepo{
		rows: []repository.DiscordBroadcastView{
			// TP dengan EvalRLower=0 -> fallback ke RiskReward (2.5)
			{SignalID: "s1", DailySeq: 1, SentDate: "2026-12-18", SentAt: time.Date(2026, 12, 18, 2, 0, 0, 0, time.UTC), Symbol: "XAUUSD", Direction: "BUY", RiskReward: 2.5, OutcomeStatus: "TP"},
			// SL dengan EvalRLower=0 -> fallback ke -1.0
			{SignalID: "s2", DailySeq: 2, SentDate: "2026-12-18", SentAt: time.Date(2026, 12, 18, 4, 0, 0, 0, time.UTC), Symbol: "XAUUSD", Direction: "SELL", RiskReward: 2.0, OutcomeStatus: "SL"},
			// NO_ENTRY tidak boleh masuk running dan tidak memengaruhi winrate/net_r
			{SignalID: "s3", DailySeq: 3, SentDate: "2026-12-18", SentAt: time.Date(2026, 12, 18, 6, 0, 0, 0, time.UTC), Symbol: "EURUSD", Direction: "BUY", RiskReward: 2.0, EvalStatus: model.EvalNoEntry},
			// PENDING/UNKNOWN -> dihitung RUNNING
			{SignalID: "s4", DailySeq: 0, SentDate: "2026-12-18", SentAt: time.Date(2026, 12, 18, 8, 0, 0, 0, time.UTC), Symbol: "EURUSD", Direction: "SELL", RiskReward: 2.0, EvalStatus: model.EvalPending},
		},
	}

	exec := newDiscordToolExecutor(repo, nil, nil, timezone.WIB, func() time.Time { return now })
	res := exec.Execute(context.Background(), "get_signals_recap", `{"period":"daily","date":"2026-12-18","include_details":true}`)
	if !res.OK {
		t.Fatalf("tool gagal: %s", res.ErrMsg)
	}
	var out map[string]any
	_ = json.Unmarshal([]byte(res.OutputJSON), &out)
	sum := out["summary"].(map[string]any)
	if sum["total_calls"] != float64(4) || sum["closed"] != float64(2) || sum["tp"] != float64(1) || sum["sl"] != float64(1) || sum["no_entry"] != float64(1) || sum["running"] != float64(1) {
		t.Fatalf("parity summary salah: %+v", sum)
	}
	if sum["winrate_pct"] != float64(50) || sum["net_r"] != float64(1.5) {
		t.Fatalf("winrate/net_r fallback salah: %+v", sum)
	}
	calls := out["calls"].([]any)
	if calls[0].(map[string]any)["outcome_r"] != float64(2.5) {
		t.Fatalf("outcome_r TP fallback harus 2.5: %+v", calls[0])
	}
	if calls[1].(map[string]any)["outcome_r"] != float64(-1) {
		t.Fatalf("outcome_r SL fallback harus -1: %+v", calls[1])
	}
	if calls[3].(map[string]any)["call"] != "Call" {
		t.Fatalf("daily_seq=0 harus dilabeli 'Call': %+v", calls[3])
	}
}

func TestToolGetSignalsRecap_ProductionSnapshotMath(t *testing.T) {
	// Snapshot 30 baris nyata dari DB produksi (2026-12-09..2026-12-18).
	now := time.Date(2026, 12, 19, 16, 0, 0, 0, time.UTC)
	mk := func(date string, seq int, st string, r float64) repository.DiscordBroadcastView {
		d, _ := time.Parse("2006-01-02", date)
		return repository.DiscordBroadcastView{
			SignalID:   fmt.Sprintf("%s-%d", date, seq),
			DailySeq:   seq,
			SentDate:   date,
			SentAt:     d.Add(time.Duration(seq) * time.Hour),
			Symbol:     "XAUUSD",
			Direction:  "SELL",
			RiskReward: 2.0,
			EvalStatus: st,
			EvalRLower: r,
		}
	}
	rows := []repository.DiscordBroadcastView{
		// Minggu lalu (2026-12-09..2026-12-12): 11 call -> 7 TP, 4 SL -> WR 63.6%, Net +10.0R
		mk("2026-12-09", 0, "TP", 2.0),
		mk("2026-12-09", 2, "TP", 1.9999999999996594),
		mk("2026-12-09", 3, "TP", 2.0004775549187825),
		mk("2026-12-10", 1, "TP", 1.9999999999999536),
		mk("2026-12-10", 2, "SL", -1),
		mk("2026-12-10", 3, "SL", -1),
		mk("2026-12-10", 4, "TP", 1.9999999999999254),
		mk("2026-12-11", 1, "SL", -1),
		mk("2026-12-11", 2, "TP", 2.0000000000000497),
		mk("2026-12-12", 1, "TP", 2.002881844380204),
		mk("2026-12-12", 2, "SL", -1),
		// Minggu ini (2026-12-14..2026-12-18): 19 call -> 7 TP, 11 SL, 1 RUNNING -> WR 38.9%, Net +3.0R
		mk("2026-12-14", 1, "TP", 1.9966996699672246),
		mk("2026-12-14", 2, "SL", -1),
		mk("2026-12-14", 3, "RUNNING", 0),
		mk("2026-12-15", 1, "SL", -1),
		mk("2026-12-15", 2, "SL", -1),
		mk("2026-12-15", 3, "SL", -1),
		mk("2026-12-15", 4, "TP", 1.9995787700084537),
		mk("2026-12-15", 5, "TP", 2.0),
		mk("2026-12-16", 1, "TP", 2.0),
		mk("2026-12-16", 2, "TP", 2.0024630541870216),
		mk("2026-12-17", 1, "SL", -1),
		mk("2026-12-17", 2, "SL", -1),
		mk("2026-12-17", 3, "SL", -1),
		mk("2026-12-17", 4, "TP", 2.0),
		mk("2026-12-17", 5, "SL", -1),
		mk("2026-12-18", 1, "SL", -1),
		mk("2026-12-18", 2, "SL", -1),
		mk("2026-12-18", 3, "TP", 1.9999999999996496),
		mk("2026-12-18", 4, "SL", -1),
	}

	repo := &fakeRangeSignalRepo{rows: rows}
	exec := newDiscordToolExecutor(repo, nil, nil, timezone.WIB, func() time.Time { return now })

	check := func(args string, wantTotal, wantTP, wantSL, wantRun int, wantWR, wantNetR float64, wantDays int) {
		t.Helper()
		res := exec.Execute(context.Background(), "get_signals_recap", args)
		if !res.OK {
			t.Fatalf("args=%s gagal: %s", args, res.ErrMsg)
		}
		var out map[string]any
		_ = json.Unmarshal([]byte(res.OutputJSON), &out)
		sum := out["summary"].(map[string]any)
		if int(sum["total_calls"].(float64)) != wantTotal ||
			int(sum["tp"].(float64)) != wantTP ||
			int(sum["sl"].(float64)) != wantSL ||
			int(sum["running"].(float64)) != wantRun ||
			sum["winrate_pct"].(float64) != wantWR ||
			sum["net_r"].(float64) != wantNetR ||
			int(out["active_days"].(float64)) != wantDays {
			t.Fatalf("args=%s mismatch: got summary=%+v active_days=%v", args, sum, out["active_days"])
		}
	}

	check(`{"period":"weekly"}`, 19, 7, 11, 1, 38.9, 3.0, 5)
	check(`{"period":"weekly","offset":-1}`, 11, 7, 4, 0, 63.6, 10.0, 4)
	check(`{"period":"monthly"}`, 30, 14, 15, 1, 48.3, 13.0, 9)
	check(`{"period":"daily","date":"2026-12-18"}`, 4, 1, 3, 0, 25.0, -1.0, 1)
	check(`{"period":"daily"}`, 0, 0, 0, 0, 0.0, 0.0, 0)
}

func TestToolGetSignalsRecap_ConcurrentSingleflightAndErrors(t *testing.T) {
	now := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
	repo := &fakeRangeSignalRepo{
		delay: 30 * time.Millisecond,
		rows: []repository.DiscordBroadcastView{
			{SignalID: "w1", DailySeq: 1, SentDate: "2026-12-15", SentAt: time.Date(2026, 12, 15, 9, 0, 0, 0, time.UTC), Symbol: "XAUUSD", EvalStatus: "TP", EvalRLower: 2.0},
		},
	}
	exec := newDiscordToolExecutor(repo, nil, nil, timezone.WIB, func() time.Time { return now })

	var wg sync.WaitGroup
	errs := make(chan string, 10)
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			res := exec.Execute(context.Background(), "get_signals_recap", `{"period":"weekly"}`)
			if !res.OK {
				errs <- res.ErrMsg
			}
		}()
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		t.Fatalf("concurrent recap error: %s", e)
	}
	if repo.rangeHits.Load() != 1 {
		t.Fatalf("10 goroutine serentak pada rentang sama harus singleflight 1x DB hit, dapat %d", repo.rangeHits.Load())
	}

	// Uji error DB + malformed JSON tidak panik
	errRepo := &fakeRangeSignalRepo{rangeErr: errors.New("connection reset")}
	execErr := newDiscordToolExecutor(errRepo, nil, nil, timezone.WIB, func() time.Time { return now })
	resErr := execErr.Execute(context.Background(), "get_signals_recap", `{bad json`)
	if resErr.OK || !strings.Contains(resErr.OutputJSON, "connection reset") {
		t.Fatalf("DB error harus menghasilkan tool error JSON rapi: ok=%v out=%s", resErr.OK, resErr.OutputJSON)
	}
}

func TestResponderV2_RecapDSMLRecoveryGuard(t *testing.T) {
	api := newRecordingDiscordAPI()
	repo := &fakeRangeSignalRepo{
		rows: []repository.DiscordBroadcastView{
			{SignalID: "w1", DailySeq: 1, SentDate: "2026-12-15", SentAt: time.Date(2026, 12, 15, 9, 0, 0, 0, time.UTC), Symbol: "XAUUSD", EvalStatus: "TP", EvalRLower: 2.0},
		},
	}
	var calls atomic.Int32
	var sawFlattened bool
	llm := &scriptableToolLLM{
		completeFn: func(_ context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
			switch calls.Add(1) {
			case 1:
				return &assistant.ChatResult{
					FinishReason: "tool_calls",
					ToolCalls: []assistant.ToolCall{{
						ID:       "tc_recap",
						Type:     "function",
						Function: assistant.ToolCallFunction{Name: "get_signals_recap", Arguments: `{"period":"weekly"}`},
					}},
				}, nil
			case 2:
				// Simulasikan DeepSeek bocor DSML pada round 2
				return &assistant.ChatResult{
					FinishReason: "stop",
					Content:      "2026-12-15",
					DSMLLeaked:   true,
				}, nil
			default:
				for _, m := range req.Messages {
					if strings.Contains(m.Content, "[DATA_TOOL_FINAL_SUDAH_LENGKAP]") {
						sawFlattened = true
					}
				}
				return &assistant.ChatResult{
					FinishReason: "stop",
					Content:      "Minggu ini mantap bro: 1 TP, 0 SL, net +2.0R.",
				}, nil
			}
		},
	}

	r, err := NewResponder(api, repo, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), Config{
		AllowedChannels: []string{"ch-1"},
		ToolLLM:         llm,
		Model:           "deepseek/deepseek-v4.1-flash",
	})
	if err != nil {
		t.Fatalf("NewResponder: %v", err)
	}
	r.now = func() time.Time { return time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC) }
	r.HandleMessage(context.Background(), "bot-1", IncomingMessage{
		ID:             "m-dsml-recap",
		ChannelID:      "ch-1",
		AuthorID:       "u-ryan",
		AuthorUsername: "sikepalabiru",
		Content:        "<@bot-1> rekap minggu ini dong",
		Mentions:       []string{"bot-1"},
	})

	if !sawFlattened {
		t.Fatalf("recovery setelah DSML leak harus pakai flattened context")
	}
	if !strings.Contains(api.repliesByID["m-dsml-recap"], "+2.0R") {
		t.Fatalf("balasan recovery tidak sesuai: %q", api.repliesByID["m-dsml-recap"])
	}
}
