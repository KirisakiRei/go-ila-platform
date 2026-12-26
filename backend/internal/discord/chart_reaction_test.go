package discord

import (
	"bytes"
	"context"
	"encoding/json"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"ila/backend/internal/market"
	"ila/backend/internal/model"
)

func makeTestCandles(start time.Time, step time.Duration, count int, base float64) []market.Candle {
	out := make([]market.Candle, count)
	price := base
	for i := 0; i < count; i++ {
		delta := 1.2
		if i%3 == 0 {
			delta = -0.9
		}
		open := price
		closeP := price + delta
		high := open
		low := closeP
		if closeP > open {
			high = closeP
			low = open
		}
		out[i] = market.Candle{
			Time:  start.Add(time.Duration(i) * step).Unix(),
			Open:  open,
			High:  high + 0.6,
			Low:   low - 0.6,
			Close: closeP,
		}
		price = closeP
	}
	return out
}

func TestRenderSignalChartPNG(t *testing.T) {
	now := time.Date(2026, 12, 10, 13, 5, 0, 0, time.UTC)
	htf := makeTestCandles(now.Add(-40*time.Hour), time.Hour, 40, 3765.0)
	ltf := makeTestCandles(now.Add(-50*5*time.Minute), 5*time.Minute, 50, 3775.0)
	sig := &model.Signal{
		SignalID:        "sig-test-chart",
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		StrategyVersion: "ila-2.0",
		FeedSource:      "FOREXCOM",
		Htf:             "H1",
		Ltf:             "M5",
		EntryPrice:      3785.26,
		StopLoss:        3773.08,
		TakeProfit:      3809.62,
		RiskReward:      2.0,
		PublishedAt:     now,
		HtfSweepJSON:    `{"detected":true,"direction":"BULLISH","fvg":{"top":3782.0,"bottom":3778.0},"sweptCandle":{"low":3773.5,"high":3780.0}}`,
		CisdJSON:        `{"detected":true,"direction":"BULLISH","cisdLevel":3784.0,"entryPrice":3785.26}`,
	}

	raw, err := RenderSignalChartPNG(ChartSnapshotInput{
		Signal:     sig,
		HTFCandles: htf,
		LTFCandles: ltf,
	})
	if err != nil {
		t.Fatalf("RenderSignalChartPNG gagal: %v", err)
	}
	img, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("hasil bukan PNG valid: %v", err)
	}
	if b := img.Bounds(); b.Dx() != 1200 || b.Dy() != 640 {
		t.Fatalf("dimensi PNG = %dx%d, ingin 1200x640", b.Dx(), b.Dy())
	}

	// Fallback satu panel bila HTF kosong tetap harus menghasilkan PNG valid.
	rawLTFOnly, err := RenderSignalChartPNG(ChartSnapshotInput{
		Signal:     sig,
		LTFCandles: ltf,
	})
	if err != nil {
		t.Fatalf("RenderSignalChartPNG LTF-only gagal: %v", err)
	}
	if _, err := png.Decode(bytes.NewReader(rawLTFOnly)); err != nil {
		t.Fatalf("LTF-only bukan PNG valid: %v", err)
	}
}

func TestAddOutcomeReactionsOrderAndAuth(t *testing.T) {
	type reqLog struct {
		method string
		path   string
		auth   string
	}
	var calls []reqLog
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls = append(calls, reqLog{
			method: r.Method,
			path:   r.URL.EscapedPath(),
			auth:   r.Header.Get("Authorization"),
		})
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	client := NewClient(srv.Client()).WithBotToken("test-bot-tok")
	client.apiBase = srv.URL
	client.reactionDelay = 0

	if err := client.AddRunningReactions(context.Background(), "111", "222"); err != nil {
		t.Fatalf("AddRunningReactions gagal: %v", err)
	}
	if err := client.AddOutcomeReactions(context.Background(), "111", "222", model.EvalTP); err != nil {
		t.Fatalf("AddOutcomeReactions TP gagal: %v", err)
	}
	if err := client.AddOutcomeReactions(context.Background(), "111", "333", model.EvalSL); err != nil {
		t.Fatalf("AddOutcomeReactions SL gagal: %v", err)
	}

	pathOf := func(msg, emoji string) string {
		return "/channels/111/messages/" + msg + "/reactions/" + url.PathEscape(emoji) + "/@me"
	}
	clearAllPath := func(msg string) string {
		return "/channels/111/messages/" + msg + "/reactions"
	}
	want := []reqLog{
		// Running: 🔄 🇷 🇺 🇳
		{http.MethodPut, pathOf("222", "\U0001F504"), "Bot test-bot-tok"},
		{http.MethodPut, pathOf("222", "\U0001F1F7"), "Bot test-bot-tok"},
		{http.MethodPut, pathOf("222", "\U0001F1FA"), "Bot test-bot-tok"},
		{http.MethodPut, pathOf("222", "\U0001F1F3"), "Bot test-bot-tok"},
		// TP: hapus semua reaction (termasuk user) lalu pasang 🎯 🇹 🇵
		{http.MethodDelete, clearAllPath("222"), "Bot test-bot-tok"},
		{http.MethodPut, pathOf("222", "\U0001F3AF"), "Bot test-bot-tok"},
		{http.MethodPut, pathOf("222", "\U0001F1F9"), "Bot test-bot-tok"},
		{http.MethodPut, pathOf("222", "\U0001F1F5"), "Bot test-bot-tok"},
		// SL: hapus semua reaction (termasuk user) lalu pasang 💀 🇸 🇱
		{http.MethodDelete, clearAllPath("333"), "Bot test-bot-tok"},
		{http.MethodPut, pathOf("333", "\U0001F480"), "Bot test-bot-tok"},
		{http.MethodPut, pathOf("333", "\U0001F1F8"), "Bot test-bot-tok"},
		{http.MethodPut, pathOf("333", "\U0001F1F1"), "Bot test-bot-tok"},
	}
	if len(calls) != len(want) {
		t.Fatalf("jumlah request reaction = %d, ingin %d", len(calls), len(want))
	}
	for i := range want {
		if calls[i] != want[i] {
			t.Errorf("call[%d] = %+v, ingin %+v", i, calls[i], want[i])
		}
	}
}

func TestAddOutcomeReactionsFallbackOn403(t *testing.T) {
	var paths []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.Method+" "+r.URL.EscapedPath())
		if r.Method == http.MethodDelete && strings.HasSuffix(r.URL.EscapedPath(), "/reactions") {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"message":"Missing Permissions"}`))
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	client := NewClient(srv.Client()).WithBotToken("test-bot-tok")
	client.apiBase = srv.URL
	client.reactionDelay = 0

	if err := client.AddOutcomeReactions(context.Background(), "111", "222", model.EvalTP); err != nil {
		t.Fatalf("fallback saat 403 tidak boleh gagal: %v", err)
	}
	// 1 DELETE all (403) + 4 DELETE @me fallback + 3 PUT TP = 8 request.
	if len(paths) != 8 {
		t.Fatalf("jumlah request fallback = %d (%v), ingin 8", len(paths), paths)
	}
}

func TestSendEmbedWithAttachmentMultipart(t *testing.T) {
	var gotPayload string
	var gotFile []byte
	var gotFilename string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/form-data;") {
			t.Errorf("Content-Type = %q, ingin multipart/form-data", r.Header.Get("Content-Type"))
		}
		mr, err := r.MultipartReader()
		if err != nil {
			t.Fatalf("MultipartReader: %v", err)
		}
		for {
			part, err := mr.NextPart()
			if err == io.EOF {
				break
			}
			if err != nil {
				t.Fatalf("NextPart: %v", err)
			}
			data, _ := io.ReadAll(part)
			switch part.FormName() {
			case "payload_json":
				gotPayload = string(data)
			case "files[0]":
				gotFilename = part.FileName()
				gotFile = data
			}
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"id":"msg-99","channel_id":"ch-77"}`))
	}))
	defer srv.Close()

	// Gunakan transport yang membelokkan host discord.com ke httptest.Server
	// agar ValidateWebhookURL tetap teruji penuh.
	tr := &http.Transport{}
	httpClient := &http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			clone := req.Clone(req.Context())
			target, _ := url.Parse(srv.URL)
			clone.URL.Scheme = target.Scheme
			clone.URL.Host = target.Host
			return tr.RoundTrip(clone)
		}),
	}
	client := NewClient(httpClient)
	fakePNG := []byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}
	res, err := client.SendEmbedWithAttachment(
		context.Background(),
		"https://discord.com/api/webhooks/123/secret",
		Embed{Title: "BUY XAUUSD"},
		&Attachment{Filename: "chart.png", ContentType: "image/png", Data: fakePNG},
	)
	if err != nil {
		t.Fatalf("SendEmbedWithAttachment gagal: %v", err)
	}
	if res.MessageID != "msg-99" || res.ChannelID != "ch-77" {
		t.Fatalf("hasil = %+v, ingin msg-99 / ch-77", res)
	}
	var payload WebhookPayload
	if err := json.Unmarshal([]byte(gotPayload), &payload); err != nil {
		t.Fatalf("payload_json tidak valid: %v", err)
	}
	if len(payload.Embeds) != 1 || payload.Embeds[0].Image == nil || payload.Embeds[0].Image.URL != "attachment://chart.png" {
		t.Fatalf("embed image tidak mengarah ke attachment://chart.png: %+v", payload.Embeds)
	}
	if gotFilename != "chart.png" || !bytes.Equal(gotFile, fakePNG) {
		t.Fatalf("file lampiran tidak cocok: name=%q len=%d", gotFilename, len(gotFile))
	}
}

func TestSendEmbedWithButtonsAndFallback(t *testing.T) {
	var seenQueries []string
	var seenComponents int
	rejectWithComponents := false

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenQueries = append(seenQueries, r.URL.RawQuery)
		var payload WebhookPayload
		_ = json.NewDecoder(r.Body).Decode(&payload)
		if r.URL.Query().Get("with_components") == "true" {
			if rejectWithComponents {
				w.WriteHeader(http.StatusBadRequest)
				_, _ = w.Write([]byte(`{"message":"cannot send components"}`))
				return
			}
			if len(payload.Components) == 1 {
				seenComponents = len(payload.Components[0].Components)
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"msg-btn-1","channel_id":"ch-1"}`))
	}))
	defer srv.Close()

	tr := &http.Transport{}
	httpClient := &http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			clone := req.Clone(req.Context())
			target, _ := url.Parse(srv.URL)
			clone.URL.Scheme = target.Scheme
			clone.URL.Host = target.Host
			return tr.RoundTrip(clone)
		}),
	}
	client := NewClient(httpClient)
	btns := []LinkButton{
		{Label: "Lihat Sinyal di #ila-signals", URL: "https://discord.com/channels/1/2/3"},
		{Label: "Pantau Chart & Performa", URL: "https://app.ilatrading.com/live/demo-1k"},
	}

	res, err := client.SendEmbedWithButtons(context.Background(), "https://discord.com/api/webhooks/123/secret", Embed{Title: "OPEN BUY · XAUUSD"}, btns)
	if err != nil {
		t.Fatalf("SendEmbedWithButtons gagal: %v", err)
	}
	if res.MessageID != "msg-btn-1" || seenComponents != 2 {
		t.Fatalf("hasil tidak sesuai: res=%+v components=%d", res, seenComponents)
	}

	// Uji fallback ketika webhook non-bot menolak with_components=true.
	rejectWithComponents = true
	seenQueries = nil
	res2, err := client.SendEmbedWithButtons(context.Background(), "https://discord.com/api/webhooks/123/secret", Embed{Title: "OPEN BUY · XAUUSD"}, btns)
	if err != nil {
		t.Fatalf("fallback tanpa components gagal: %v", err)
	}
	if res2.MessageID != "msg-btn-1" || len(seenQueries) != 2 || seenQueries[1] != "wait=true" {
		t.Fatalf("expected fallback to wait=true, got queries=%v", seenQueries)
	}
}
