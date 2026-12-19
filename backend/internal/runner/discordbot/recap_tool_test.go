package discordbot

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"strings"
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
}

func (f *fakeRangeSignalRepo) FindSignalByBroadcastMessageID(_ context.Context, _ string) (*model.Signal, error) {
	return nil, nil
}
func (f *fakeRangeSignalRepo) ListRecent(_ context.Context, _ int) ([]repository.DiscordBroadcastView, error) {
	return f.rows, nil
}
func (f *fakeRangeSignalRepo) ListForRecapDateRange(_ context.Context, startDateWIB, endDateWIB string) ([]repository.DiscordBroadcastView, error) {
	f.rangeHits.Add(1)
	f.lastStart = startDateWIB
	f.lastEnd = endDateWIB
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
