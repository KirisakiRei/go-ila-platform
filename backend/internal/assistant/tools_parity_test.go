package assistant

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/market"
	"ila/backend/internal/repository"
)

type fakeRecapSignals struct {
	rows      []repository.DiscordBroadcastView
	lastStart string
	lastEnd   string
}

func (f *fakeRecapSignals) ListForRecapDateRange(_ context.Context, startDateWIB, endDateWIB string) ([]repository.DiscordBroadcastView, error) {
	f.lastStart = startDateWIB
	f.lastEnd = endDateWIB
	return f.rows, nil
}

type countingCandles struct {
	calls   int
	candles []market.Candle
}

func (c *countingCandles) Candles(_ context.Context, _, _, _ string, _ int) ([]market.Candle, string, error) {
	c.calls++
	return c.candles, "FOREXCOM", nil
}

func TestToolsParity_GetSignalsRecapRespectsWatchlist(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC) // Rabu 16 Des 2026 17:00 WIB

	recap := &fakeRecapSignals{rows: []repository.DiscordBroadcastView{
		{SignalID: "s1", Symbol: "XAUUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", SentDate: "2026-12-15", SentAt: now.Add(-24 * time.Hour), EvalStatus: "TP", EvalRLower: 2.0, RiskReward: 2.0},
		{SignalID: "s2", Symbol: "XAUUSD", Direction: "SELL", Htf: "H4", Ltf: "M15", SentDate: "2026-12-16", SentAt: now.Add(-2 * time.Hour), EvalStatus: "SL", EvalRLower: -1.0, RiskReward: 2.0},
		{SignalID: "s3", Symbol: "EURUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", SentDate: "2026-12-16", SentAt: now.Add(-1 * time.Hour), EvalStatus: "TP", EvalRLower: 2.0, RiskReward: 2.0},
	}}

	deps := ToolDeps{
		Accounts: &fakeAccounts{subs: []dto.SubscriptionResponse{
			{ID: "sub-xau", Symbol: "XAUUSD", IsActive: true},
		}},
		RecapSignals: recap,
		Clock:        func() time.Time { return now },
	}

	// Tanpa filter simbol: hanya XAUUSD yang dipantau masuk rekap (EURUSD tersaring).
	res := ExecuteTool(ctx, deps, "u1", "get_signals_recap", `{"period":"weekly","include_details":true}`)
	if !res.OK {
		t.Fatalf("get_signals_recap gagal: %+v", res)
	}
	var out struct {
		Period  string `json:"period"`
		Summary struct {
			TotalCalls int     `json:"total_calls"`
			TP         int     `json:"tp"`
			SL         int     `json:"sl"`
			WinratePct float64 `json:"winrate_pct"`
			NetR       float64 `json:"net_r"`
		} `json:"summary"`
		Calls []map[string]any `json:"calls"`
	}
	if err := json.Unmarshal([]byte(res.OutputJSON), &out); err != nil {
		t.Fatalf("unmarshal recap: %v", err)
	}
	if out.Period != "weekly" || out.Summary.TotalCalls != 2 || out.Summary.TP != 1 || out.Summary.SL != 1 || out.Summary.NetR != 1.0 || len(out.Calls) != 2 {
		t.Fatalf("rekap tidak sesuai (EURUSD seharusnya tersaring): %+v", out)
	}

	// Filter pair tidak dipantau -> ditolak PAIR_NOT_WATCHED.
	denied := ExecuteTool(ctx, deps, "u1", "get_signals_recap", `{"period":"daily","symbol":"EURUSD"}`)
	if denied.OK || decodeToolErrCode(t, denied) != "PAIR_NOT_WATCHED" {
		t.Fatalf("pair tak dipantau harus ditolak PAIR_NOT_WATCHED, dapat %+v", denied)
	}
}

func TestToolsParity_EvaluateILA2SetupAndInspectCandlesUpgrades(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)

	candles := make([]market.Candle, 0, 30)
	baseT := now.Add(-30 * 4 * time.Hour)
	for i := 0; i < 30; i++ {
		o := 2600.0 + float64(i)
		candles = append(candles, market.Candle{
			Time:  baseT.Add(time.Duration(i) * 4 * time.Hour).Unix(),
			Open:  o,
			High:  o + 5,
			Low:   o - 3,
			Close: o + 2,
		})
	}
	cc := &countingCandles{candles: candles}
	deps := ToolDeps{
		Accounts: &fakeAccounts{subs: []dto.SubscriptionResponse{
			{ID: "sub-xau", Symbol: "XAUUSD", IsActive: true},
		}},
		Candles:     cc,
		CandleCache: NewCandleTTLCache(time.Minute, 32),
		Clock:       func() time.Time { return now },
	}

	// 1. evaluate_ila2_setup menolak pair yang tidak dipantau.
	denied := ExecuteTool(ctx, deps, "u1", "evaluate_ila2_setup", `{"symbol":"EURUSD","htf":"H4"}`)
	if denied.OK || decodeToolErrCode(t, denied) != "PAIR_NOT_WATCHED" {
		t.Fatalf("evaluate_ila2_setup pair tak dipantau harus PAIR_NOT_WATCHED, dapat %+v", denied)
	}

	// 2. evaluate_ila2_setup sukses untuk XAUUSD H4.
	evRes := ExecuteTool(ctx, deps, "u1", "evaluate_ila2_setup", `{"symbol":"XAUUSD","htf":"H4"}`)
	if !evRes.OK {
		t.Fatalf("evaluate_ila2_setup XAUUSD H4 gagal: %+v", evRes)
	}
	var evOut map[string]any
	_ = json.Unmarshal([]byte(evRes.OutputJSON), &evOut)
	if evOut["htf"] != "H4" || evOut["ltf"] != "M15" || evOut["available"] != true {
		t.Fatalf("hasil evaluate_ila2_setup tak sesuai: %+v", evOut)
	}

	// 3. inspect_trade_candles menolak 3M/1M ambigu dan menerima Q/MN.
	ambig := ExecuteTool(ctx, deps, "u1", "inspect_trade_candles", `{"symbol":"XAUUSD","timeframe":"3M"}`)
	if ambig.OK || decodeToolErrCode(t, ambig) != "BAD_ARGS" {
		t.Fatalf("3M harus ditolak sebagai ambigu, dapat %+v", ambig)
	}
	qRes := ExecuteTool(ctx, deps, "u1", "inspect_trade_candles", `{"symbol":"XAUUSD","timeframe":"Q","limit":10}`)
	if !qRes.OK {
		t.Fatalf("timeframe Q harus diterima, dapat %+v", qRes)
	}
	// Panggil ulang persis sama -> harus hit CandleCache (jumlah panggilan tidak naik).
	callsBefore := cc.calls
	qRes2 := ExecuteTool(ctx, deps, "u1", "inspect_trade_candles", `{"symbol":"XAUUSD","timeframe":"Q","limit":10}`)
	if !qRes2.OK || cc.calls != callsBefore {
		t.Fatalf("CandleCache harus mencegah panggilan ulang (calls before=%d after=%d)", callsBefore, cc.calls)
	}

	// 4. around_time_wib di luar jendela -> out_of_range = true.
	oor := ExecuteTool(ctx, deps, "u1", "inspect_trade_candles", `{"symbol":"XAUUSD","timeframe":"H4","around_time_wib":"2020-01-01 10:00"}`)
	if !oor.OK {
		t.Fatalf("out_of_range seharusnya tetap toolOK dengan available=false: %+v", oor)
	}
	var oorOut map[string]any
	_ = json.Unmarshal([]byte(oor.OutputJSON), &oorOut)
	if oorOut["out_of_range"] != true || oorOut["available"] != false {
		t.Fatalf("diharapkan out_of_range=true, dapat %+v", oorOut)
	}
}

func TestPrepareVisionImages_ValidationAndOptimization(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 16, 16))
	img.Set(0, 0, color.RGBA{R: 255, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	validURI := "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())

	// Valid 1 gambar PNG.
	out, err := PrepareVisionImages([]ImagePart{{DataURI: validURI}})
	if err != nil || len(out) != 1 || out[0].MimeType != "image/png" {
		t.Fatalf("PNG valid harus lolos, dapat out=%+v err=%v", out, err)
	}

	// Tolak >2 gambar.
	if _, err := PrepareVisionImages([]ImagePart{{DataURI: validURI}, {DataURI: validURI}, {DataURI: validURI}}); err == nil {
		t.Fatal("diharapkan error untuk >2 gambar")
	}

	// Tolak file bukan gambar yang disamarkan sebagai image/png.
	fakeURI := "data:image/png;base64," + base64.StdEncoding.EncodeToString([]byte("<html><script>alert(1)</script></html>"))
	if _, err := PrepareVisionImages([]ImagePart{{DataURI: fakeURI}}); err == nil {
		t.Fatal("diharapkan error untuk payload HTML yang disamarkan sebagai PNG")
	}
}
