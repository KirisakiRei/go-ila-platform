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
	var paths []string
	var auths []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPut {
			t.Errorf("method = %s, ingin PUT", r.Method)
		}
		paths = append(paths, r.URL.EscapedPath())
		auths = append(auths, r.Header.Get("Authorization"))
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	client := NewClient(srv.Client()).WithBotToken("test-bot-tok")
	client.apiBase = srv.URL
	client.reactionDelay = 0

	if err := client.AddOutcomeReactions(context.Background(), "111", "222", model.EvalTP); err != nil {
		t.Fatalf("AddOutcomeReactions TP gagal: %v", err)
	}
	if err := client.AddOutcomeReactions(context.Background(), "111", "333", model.EvalSL); err != nil {
		t.Fatalf("AddOutcomeReactions SL gagal: %v", err)
	}

	want := []string{
		"/channels/111/messages/222/reactions/" + url.PathEscape("\U0001F1F9") + "/@me",
		"/channels/111/messages/222/reactions/" + url.PathEscape("\U0001F1F5") + "/@me",
		"/channels/111/messages/333/reactions/" + url.PathEscape("\U0001F1F8") + "/@me",
		"/channels/111/messages/333/reactions/" + url.PathEscape("\U0001F1F1") + "/@me",
	}
	if len(paths) != len(want) {
		t.Fatalf("jumlah request reaction = %d, ingin %d (%v)", len(paths), len(want), paths)
	}
	for i := range want {
		if paths[i] != want[i] {
			t.Errorf("path[%d] = %q, ingin %q", i, paths[i], want[i])
		}
		if auths[i] != "Bot test-bot-tok" {
			t.Errorf("auth[%d] = %q, ingin Bot test-bot-tok", i, auths[i])
		}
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
