package discord

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"ila/backend/internal/model"
)

func TestValidateAndMaskWebhookURL(t *testing.T) {
	valid := "https://discord.com/api/webhooks/1234567890/abcdefghijklmnopqrstuvwxyz"
	if err := ValidateWebhookURL(valid); err != nil {
		t.Fatalf("URL valid ditolak: %v", err)
	}
	masked := MaskWebhookURL(valid)
	if strings.Contains(masked, "abcdefghijklmnopqrstuvwxyz") || !strings.HasSuffix(masked, "wxyz") {
		t.Fatalf("mask tidak menyamarkan token: %q", masked)
	}

	bad := []string{
		"",
		"http://discord.com/api/webhooks/1/tok",
		"https://evil.example.com/api/webhooks/1/tok",
		"https://discord.com/api/other/1/tok",
		"https://discord.com/api/webhooks/1",
	}
	for _, u := range bad {
		if err := ValidateWebhookURL(u); err == nil {
			t.Fatalf("URL tidak sah seharusnya ditolak: %q", u)
		}
	}
}

func TestMatchesSignalFilters(t *testing.T) {
	cfg := SignalConfig{
		Enabled:     true,
		Symbols:     []string{"XAUUSD", "EURUSD"},
		Strategies:  []string{"ila-2.0"},
		Cycles:      []string{"4H/15M"},
		FeedSources: []string{"FOREXCOM"},
	}
	cfg.Normalize()

	sig := &model.Signal{
		Symbol:          "xauusd",
		StrategyVersion: "ILA-2.0",
		Htf:             "H4",
		Ltf:             "M15",
		FeedSource:      "forexcom",
	}
	if !cfg.MatchesSignal(sig) {
		t.Fatal("sinyal yang cocok harus lolos filter")
	}

	sigOtherPair := *sig
	sigOtherPair.Symbol = "GBPUSD"
	if cfg.MatchesSignal(&sigOtherPair) {
		t.Fatal("pair di luar whitelist tidak boleh lolos")
	}

	sigOtherCycle := *sig
	sigOtherCycle.Htf = "H1"
	sigOtherCycle.Ltf = "M5"
	if cfg.MatchesSignal(&sigOtherCycle) {
		t.Fatal("cycle di luar whitelist tidak boleh lolos")
	}

	cfg.Enabled = false
	if cfg.MatchesSignal(sig) {
		t.Fatal("config nonaktif tidak boleh lolos")
	}
}

func TestBuildSignalAndRecapEmbeds(t *testing.T) {
	pub := time.Date(2026, 12, 9, 13, 0, 0, 0, time.UTC)
	sig := &model.Signal{
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		StrategyVersion: "ila-2.0",
		FeedSource:      "FOREXCOM",
		Htf:             "H4",
		Ltf:             "M15",
		EntryPrice:      2648.5,
		StopLoss:        2641.2,
		TakeProfit:      2663.1,
		RiskReward:      2.0,
		PublishedAt:     pub,
		ExpiresAt:       pub.Add(15 * time.Minute),
	}
	embed := BuildSignalEmbed(sig)
	if embed.Color != colorBuy || !strings.Contains(embed.Title, "BUY · XAUUSD") {
		t.Fatalf("embed sinyal tidak sesuai: %+v", embed)
	}
	if embed.Footer == nil || !strings.Contains(embed.Footer.Text, "Bukan nasihat keuangan") {
		t.Fatalf("footer sinyal tidak sesuai: %+v", embed.Footer)
	}

	recap := BuildRecapEmbed("2026-12-09", []RecapItem{
		{Symbol: "XAUUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", RiskReward: 2, EvalStatus: model.EvalTP, EvalRLower: 2},
		{Symbol: "EURUSD", Direction: "SELL", Htf: "H1", Ltf: "M5", RiskReward: 2, EvalStatus: model.EvalSL, EvalRLower: -1},
		{Symbol: "GBPUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", RiskReward: 2, EvalStatus: model.EvalRunning},
	})
	if recap.Color != colorBuy || !strings.Contains(recap.Title, "09 Des 2026") {
		t.Fatalf("embed rekap tidak sesuai: %+v", recap)
	}
	if recap.Footer == nil || recap.Footer.Text != "ILA Platform · Rekap harian" {
		t.Fatalf("footer rekap harus ringkas: %+v", recap.Footer)
	}
	if !strings.Contains(recap.Description, "XAUUSD") || !strings.Contains(recap.Description, "Running") {
		t.Fatalf("daftar sinyal rekap kurang: %s", recap.Description)
	}
}

func TestRecapTargetDate(t *testing.T) {
	morning := time.Date(2026, 12, 9, 6, 5, 0, 0, WIBLocation)
	if got := RecapTargetDate(morning, 6); got != "2026-12-08" {
		t.Fatalf("rekap pagi harus rekap kemarin, dapat %s", got)
	}
	night := time.Date(2026, 12, 9, 22, 5, 0, 0, WIBLocation)
	if got := RecapTargetDate(night, 22); got != "2026-12-09" {
		t.Fatalf("rekap malam harus rekap hari ini, dapat %s", got)
	}
}

func TestTradingDateKeyResetsAt18NY(t *testing.T) {
	// EST (Desember): 17:59 EST (05:59 WIB) vs 18:00 EST (06:00 WIB).
	if got := TradingDateKey(time.Date(2026, 12, 8, 22, 59, 0, 0, time.UTC)); got != "2026-12-08" {
		t.Fatalf("sebelum 18:00 EST = %q, ingin 2026-12-08", got)
	}
	if got := TradingDateKey(time.Date(2026, 12, 8, 23, 0, 0, 0, time.UTC)); got != "2026-12-09" {
		t.Fatalf("tepat 18:00 EST = %q, ingin 2026-12-09", got)
	}
	// EDT (Juli): 17:59 EDT (04:59 WIB) vs 18:00 EDT (05:00 WIB).
	if got := TradingDateKey(time.Date(2026, 7, 8, 21, 59, 0, 0, time.UTC)); got != "2026-07-08" {
		t.Fatalf("sebelum 18:00 EDT = %q, ingin 2026-07-08", got)
	}
	if got := TradingDateKey(time.Date(2026, 7, 8, 22, 0, 0, 0, time.UTC)); got != "2026-07-09" {
		t.Fatalf("tepat 18:00 EDT = %q, ingin 2026-07-09", got)
	}
}

func TestClientRetry429(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := hits.Add(1)
		if n == 1 {
			w.Header().Set("Retry-After", "0.05")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"retry_after":0.05}`))
			return
		}
		var payload WebhookPayload
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || len(payload.Embeds) != 1 {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"id":"msg-999"}`))
	}))
	defer srv.Close()

	rt := roundTripFunc(func(req *http.Request) (*http.Response, error) {
		req2 := req.Clone(req.Context())
		req2.URL.Scheme = "http"
		req2.URL.Host = strings.TrimPrefix(srv.URL, "http://")
		return http.DefaultTransport.RoundTrip(req2)
	})
	client := NewClient(&http.Client{Transport: rt, Timeout: 5 * time.Second})
	msgID, err := client.SendEmbed(context.Background(), "https://discord.com/api/webhooks/111/secret-token", Embed{Title: "Test"})
	if err != nil {
		t.Fatalf("SendEmbed gagal setelah retry 429: %v", err)
	}
	if msgID != "msg-999" || hits.Load() != 2 {
		t.Fatalf("msgID=%q hits=%d, ingin msg-999 & 2", msgID, hits.Load())
	}
}

func TestBuildOutcomeEmbedAndJumpLink(t *testing.T) {
	sent := time.Date(2026, 12, 9, 8, 0, 0, 0, time.UTC)
	closed := sent.Add(3*time.Hour + 25*time.Minute)
	e := BuildOutcomeEmbed(OutcomeEmbedInput{
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		StrategyVersion: "ila-2.0",
		Htf:             "H4",
		Ltf:             "M15",
		EntryPrice:      2650,
		StopLoss:        2640,
		TakeProfit:      2670,
		RiskReward:      2,
		DailySeq:        2,
		CycleSeq:        1,
		CycleLimit:      2,
		OutcomeStatus:   model.EvalTP,
		OutcomeR:        2.0,
		SentAt:          sent,
		ClosedAt:        closed,
		GuildID:         "100",
		ChannelID:       "200",
		MessageID:       "300",
	})
	if !strings.Contains(e.Title, "TP TERCAPAI") || !strings.Contains(e.Title, "#02") {
		t.Fatalf("judul outcome tidak sesuai: %q", e.Title)
	}
	if !strings.Contains(e.Description, "https://discord.com/channels/100/200/300") {
		t.Fatalf("jump link tidak muncul di deskripsi: %q", e.Description)
	}
	if !strings.Contains(e.Description, "`1/2`") {
		t.Fatalf("counter cycle 1/2 tidak muncul di deskripsi: %q", e.Description)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }
