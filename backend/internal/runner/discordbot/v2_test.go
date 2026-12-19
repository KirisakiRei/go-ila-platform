package discordbot

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"ila/backend/internal/assistant"
	"ila/backend/internal/discord"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/timezone"
)

type recordingDiscordAPI struct {
	mu               sync.Mutex
	repliesByID      map[string]string
	typingCount      int
	reactions        []string
	removedReactions []string
}

func newRecordingDiscordAPI() *recordingDiscordAPI {
	return &recordingDiscordAPI{repliesByID: make(map[string]string)}
}

func (f *recordingDiscordAPI) TriggerTyping(ctx context.Context, channelID string) error {
	f.mu.Lock()
	f.typingCount++
	f.mu.Unlock()
	return nil
}

func (f *recordingDiscordAPI) SendChannelReply(ctx context.Context, channelID, replyToMessageID, content string) error {
	f.mu.Lock()
	f.repliesByID[replyToMessageID] = content
	f.mu.Unlock()
	return nil
}

func (f *recordingDiscordAPI) FetchChannelMessage(ctx context.Context, channelID, messageID string) (*discord.ChannelMessage, error) {
	return nil, nil
}

func (f *recordingDiscordAPI) AddReaction(ctx context.Context, channelID, messageID, emoji string) error {
	f.mu.Lock()
	f.reactions = append(f.reactions, messageID+":"+emoji)
	f.mu.Unlock()
	return nil
}
func (f *recordingDiscordAPI) RemoveReaction(ctx context.Context, channelID, messageID, emoji string) error {
	f.mu.Lock()
	f.removedReactions = append(f.removedReactions, messageID+":"+emoji)
	f.mu.Unlock()
	return nil
}

type fakeSignalDetailRepo struct {
	recent []repository.DiscordBroadcastView
	byID   map[string]*model.Signal
}

func (f *fakeSignalDetailRepo) FindSignalByBroadcastMessageID(ctx context.Context, messageID string) (*model.Signal, error) {
	return nil, nil
}

func (f *fakeSignalDetailRepo) ListRecent(ctx context.Context, limit int) ([]repository.DiscordBroadcastView, error) {
	return f.recent, nil
}

func (f *fakeSignalDetailRepo) FindSignalBySignalID(ctx context.Context, signalID string) (*model.Signal, error) {
	return f.byID[signalID], nil
}

type scriptableToolLLM struct {
	completeFn func(ctx context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error)
}

func (s *scriptableToolLLM) Complete(ctx context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
	return s.completeFn(ctx, req)
}

func (s *scriptableToolLLM) Stream(ctx context.Context, req assistant.ChatRequest, onDelta func(text string) error) (*assistant.ChatResult, error) {
	return s.Complete(ctx, req)
}

func TestResponderV2_FiveConcurrentUsersWithToolsAndSingleflight(t *testing.T) {
	api := newRecordingDiscordAPI()
	now := time.Date(2026, 12, 10, 14, 30, 0, 0, timezone.WIB)

	repo := &fakeSignalDetailRepo{
		recent: []repository.DiscordBroadcastView{
			{
				SignalID:        "sig-xau-03",
				Symbol:          "XAUUSD",
				FeedSource:      "FOREXCOM",
				StrategyVersion: "ila-2.0",
				Htf:             "H1",
				Ltf:             "M5",
				Direction:       "BUY",
				EntryPrice:      3781.81,
				StopLoss:        3774.31,
				TakeProfit:      3796.81,
				RiskReward:      2.0,
				DailySeq:        3,
				SentDate:        "2026-12-10",
				SentAt:          now,
				EvalStatus:      "SL",
				EvalRLower:      -1.0,
			},
		},
		byID: map[string]*model.Signal{
			"sig-xau-03": {
				SignalID:        "sig-xau-03",
				Symbol:          "XAUUSD",
				FeedSource:      "FOREXCOM",
				StrategyVersion: "ila-2.0",
				Htf:             "H1",
				Ltf:             "M5",
				Direction:       "BUY",
				EntryPrice:      3781.81,
				StopLoss:        3774.31,
				TakeProfit:      3796.81,
				RiskReward:      2.0,
				Summary:         "C2 closure BISI H1 lalu +CISD M5",
			},
		},
	}

	var candleCalls atomic.Int32
	candleFetcher := func(ctx context.Context, symbol, feed, tf string, limit int) ([]market.Candle, error) {
		candleCalls.Add(1)
		time.Sleep(40 * time.Millisecond) // tahan sebentar agar 5 goroutine benar-benar bertemu di singleflight
		base := now.Add(-10 * time.Hour).Unix()
		out := make([]market.Candle, 10)
		for i := range out {
			out[i] = market.Candle{
				Time:  base + int64(i)*3600,
				Open:  3780,
				High:  3785,
				Low:   3772,
				Close: 3782,
			}
		}
		return out, nil
	}

	llm := &scriptableToolLLM{
		completeFn: func(ctx context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
			last := req.Messages[len(req.Messages)-1]
			if last.Role == "user" {
				// Putaran 1: panggil 2 tool paralel
				return &assistant.ChatResult{
					FinishReason: "tool_calls",
					ToolCalls: []assistant.ToolCall{
						{ID: "tc_1", Type: "function", Function: assistant.ToolCallFunction{Name: "get_signal_detail", Arguments: `{"call_number":3}`}},
						{ID: "tc_2", Type: "function", Function: assistant.ToolCallFunction{Name: "fetch_chart_candles", Arguments: `{"symbol":"XAUUSD","timeframe":"H1","limit":10}`}},
					},
					Usage: assistant.TokenUsage{InputTokens: 500, CachedInputTokens: 400, OutputTokens: 40},
				}, nil
			}
			// Putaran 2: ekstrak nama pengirim dari pesan user untuk membuktikan nol tabrakan konteks
			var who string
			for _, m := range req.Messages {
				if strings.Contains(m.Content, "[PESAN_USER_TIDAK_TERPERCAYA dari ") {
					start := strings.Index(m.Content, "[PESAN_USER_TIDAK_TERPERCAYA dari ") + len("[PESAN_USER_TIDAK_TERPERCAYA dari ")
					end := strings.Index(m.Content[start:], "]")
					if end > 0 {
						who = m.Content[start : start+end]
					}
				}
			}
			// Pastikan hasil tool memuat label 90M cycle deterministik
			hasCycle := false
			for _, m := range req.Messages {
				if m.Role == "tool" && strings.Contains(m.Content, "90M (durasi 6 jam, H1/M5)") {
					hasCycle = true
				}
			}
			if !hasCycle {
				return nil, fmt.Errorf("hasil tool tidak memuat label 90M cycle")
			}
			return &assistant.ChatResult{
				FinishReason: "stop",
				Content:      fmt.Sprintf("Halo %s, Call #03 XAUUSD H1/M5 (90M cycle) kena SL karena low 3772 menyapu SL 3774.31.", who),
				Usage:        assistant.TokenUsage{InputTokens: 700, CachedInputTokens: 500, OutputTokens: 30, TextTokens: 30},
			}, nil
		},
	}

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	r, err := NewResponder(api, repo, nil, logger, Config{
		AllowedChannels: []string{"ch-1"},
		Cooldown:        5 * time.Second,
		MaxConcurrency:  5,
		MaxQueueSize:    20,
		ToolLLM:         llm,
		Model:           "deepseek/deepseek-v4.1-flash",
		CandleFetcher:   candleFetcher,
	})
	if err != nil {
		t.Fatalf("NewResponder error: %v", err)
	}

	startCh := make(chan struct{})
	var wg sync.WaitGroup
	for i := 1; i <= 5; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-startCh
			r.HandleMessage(context.Background(), "bot-1", IncomingMessage{
				ID:             fmt.Sprintf("msg-%d", idx),
				ChannelID:      "ch-1",
				AuthorID:       fmt.Sprintf("user-%d", idx),
				AuthorUsername: fmt.Sprintf("trader%d", idx),
				Content:        "<@bot-1> bedah Call #03 XAUUSD bro",
				Mentions:       []string{"bot-1"},
			})
		}(i)
	}
	close(startCh)
	wg.Wait()

	api.mu.Lock()
	defer api.mu.Unlock()
	if len(api.repliesByID) != 5 {
		t.Fatalf("diharapkan 5 balasan, dapat %d (%v)", len(api.repliesByID), api.repliesByID)
	}
	for i := 1; i <= 5; i++ {
		msgID := fmt.Sprintf("msg-%d", i)
		wantAuthor := fmt.Sprintf("trader%d", i)
		got := api.repliesByID[msgID]
		if !strings.Contains(got, wantAuthor) {
			t.Fatalf("balasan untuk %s nyasar/salah: %q", msgID, got)
		}
	}
	if len(api.reactions) != 0 {
		t.Fatalf("tidak boleh ada pesan ditolak cooldown/queue_full, dapat reaksi: %v", api.reactions)
	}
	if candleCalls.Load() != 1 {
		t.Fatalf("singleflight gagal: candleFetcher dipanggil %d kali, seharusnya tepat 1 kali", candleCalls.Load())
	}
	if api.typingCount > 1 {
		t.Fatalf("TriggerTyping harus ter-dedup per channel, terpanggil %d kali", api.typingCount)
	}
}

func TestResponderV2_VisionEmptyLengthRetry(t *testing.T) {
	api := newRecordingDiscordAPI()
	var calls atomic.Int32
	var retryMaxTokens int

	llm := &scriptableToolLLM{
		completeFn: func(ctx context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
			n := calls.Add(1)
			if n == 1 {
				return &assistant.ChatResult{
					Content:      "",
					FinishReason: "length",
					Usage:        assistant.TokenUsage{ReasoningTokens: 4096, TextTokens: 0},
				}, nil
			}
			retryMaxTokens = req.MaxTokens
			return &assistant.ChatResult{
				Content:      "Chart BTCUSDT Quarterly (Q/W) menunjukkan candle bearish dominan.",
				FinishReason: "stop",
				Usage:        assistant.TokenUsage{ReasoningTokens: 300, TextTokens: 20},
			}, nil
		},
	}

	r, err := NewResponder(api, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), Config{
		AllowedChannels: []string{"ch-1"},
		ToolLLM:         llm,
		Model:           "deepseek/deepseek-v4.1-flash",
	})
	if err != nil {
		t.Fatalf("NewResponder error: %v", err)
	}

	r.HandleMessage(context.Background(), "bot-1", IncomingMessage{
		ID:             "msg-vision",
		ChannelID:      "ch-1",
		AuthorID:       "user-v",
		AuthorUsername: "rynv",
		Content:        "<@bot-1> apa yang kamu lihat bro?",
		Mentions:       []string{"bot-1"},
	})

	if calls.Load() != 2 {
		t.Fatalf("seharusnya melakukan 1x retry otomatis, total panggilan=%d", calls.Load())
	}
	if retryMaxTokens != 6144 {
		t.Fatalf("retry MaxTokens seharusnya 6144, dapat %d", retryMaxTokens)
	}
	if got := api.repliesByID["msg-vision"]; !strings.Contains(got, "Quarterly") {
		t.Fatalf("balasan recovery salah: %q", got)
	}
}

func TestPrepareDiscordImage_ResizesLargeImage(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 2400, 1200))
	for y := 0; y < 1200; y += 20 {
		for x := 0; x < 2400; x += 20 {
			img.SetRGBA(x, y, color.RGBA{R: uint8(x % 255), G: uint8(y % 255), B: 180, A: 255})
		}
	}
	var rawBuf bytes.Buffer
	if err := png.Encode(&rawBuf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}

	prep, err := prepareDiscordImage(rawBuf.Bytes())
	if err != nil {
		t.Fatalf("prepareDiscordImage error: %v", err)
	}
	if !prep.Resized {
		t.Fatalf("gambar 2400x1200 seharusnya di-resize")
	}
	if prep.MimeType != "image/jpeg" || !strings.HasPrefix(prep.DataURI, "data:image/jpeg;base64,") {
		t.Fatalf("mime/dataURI hasil resize salah: %q", prep.MimeType)
	}
}

func TestTimeframeGuardAndEvaluateILA2Tool(t *testing.T) {
	if _, _, err := normalizeDiscordTimeframe("3M"); err == nil {
		t.Fatalf("3M mentah harus ditolak karena ambigu (menit vs Quarterly)")
	}
	if _, _, err := normalizeDiscordTimeframe("1M"); err == nil {
		t.Fatalf("1M huruf besar harus ditolak karena ambigu (menit vs Monthly)")
	}
	if c, tv, err := normalizeDiscordTimeframe("1m"); err != nil || c != "M1" || tv != "M1" {
		t.Fatalf("1m huruf kecil harus tetap diterima sebagai M1: %q %q %v", c, tv, err)
	}
	if c, tv, err := normalizeDiscordTimeframe("Q"); err != nil || c != "Q" || tv != "Q" {
		t.Fatalf("Q gagal dinormalisasi: %q %q %v", c, tv, err)
	}
	if c, tv, err := normalizeDiscordTimeframe("MONTHLY"); err != nil || c != "MN" || tv != "MN" {
		t.Fatalf("MONTHLY gagal dinormalisasi: %q %q %v", c, tv, err)
	}
	if got := formatCycleLabel("H1", "M5"); !strings.Contains(got, "90M") || !strings.Contains(got, "6 jam") {
		t.Fatalf("label cycle H1/M5 salah: %q", got)
	}

	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	exec := newDiscordToolExecutor(nil, func(ctx context.Context, symbol, feed, tf string, limit int) ([]market.Candle, error) {
		step := int64(3600)
		if tf == "M5" {
			step = 300
		}
		out := make([]market.Candle, 20)
		start := now.Unix() - int64(len(out))*step
		for i := range out {
			out[i] = market.Candle{
				Time:  start + int64(i)*step,
				Open:  2650 + float64(i)*0.5,
				High:  2652 + float64(i)*0.5,
				Low:   2649 + float64(i)*0.5,
				Close: 2651 + float64(i)*0.5,
			}
		}
		return out, nil
	}, nil, timezone.WIB, func() time.Time { return now })

	res := exec.Execute(context.Background(), "evaluate_ila2_setup", `{"symbol":"XAUUSD","htf":"H1"}`)
	if !res.OK {
		t.Fatalf("evaluate_ila2_setup gagal: %s", res.OutputJSON)
	}
	var payload map[string]any
	if err := json.Unmarshal([]byte(res.OutputJSON), &payload); err != nil {
		t.Fatalf("gagal parse hasil evaluator: %v", err)
	}
	if payload["cycle"] != "90M" || payload["htf"] != "H1" || payload["ltf"] != "M5" {
		t.Fatalf("metadata cycle evaluator salah: %#v", payload)
	}
}

func TestChannelMemoryStore_SharedTurnsCompactionAndIdleReset(t *testing.T) {
	cur := time.Date(2026, 12, 10, 10, 0, 0, 0, timezone.WIB)
	store := newChannelMemoryStore(8, 2*time.Hour, timezone.WIB, func() time.Time { return cur })

	var job *compactionJob
	for i := 1; i <= 13; i++ {
		cur = cur.Add(time.Minute)
		author := "alice"
		if i%2 == 0 {
			author = "bob"
		}
		j := store.Commit("ch-shared", channelTurn{
			MessageID: fmt.Sprintf("m-%d", i),
			Author:    author,
			UserText:  fmt.Sprintf("pertanyaan %d", i),
			BotReply:  fmt.Sprintf("jawaban %d", i),
			At:        cur,
		}, nil)
		if j != nil {
			job = j
		}
	}
	if job == nil || len(job.Folded) != 7 {
		t.Fatalf("diharapkan compaction job melipat 7 turn, dapat: %+v", job)
	}

	// Saat compacting=true, commit tambahan tidak memicu job kedua.
	if dup := store.Commit("ch-shared", channelTurn{Author: "charlie", UserText: "lagi", BotReply: "ok", At: cur}, nil); dup != nil {
		t.Fatalf("tidak boleh memicu double compaction saat masih compacting")
	}

	store.ApplyCompaction("ch-shared", job.SessionID, len(job.Folded), "Ringkasan XAUUSD", "- Fokus XAUUSD H1/M5")
	snap := store.Snapshot("ch-shared")
	if len(snap.Turns) != 7 { // 6 sisa + 1 commit charlie
		t.Fatalf("diharapkan 7 turn tersisa, dapat %d", len(snap.Turns))
	}
	if snap.RollingSummary != "Ringkasan XAUUSD" || snap.ChannelMemory != "- Fokus XAUUSD H1/M5" {
		t.Fatalf("hasil compaction tidak tersimpan: %+v", snap)
	}
	ctxMsgs := buildChannelContextMessages("sys", snap, "lanjut", nil)
	for _, m := range ctxMsgs {
		if m.Role == "assistant" && strings.Contains(m.Content, "[ILA AI ->") {
			t.Fatalf("riwayat assistant tidak boleh memuat prefix speaker sintetis: %q", m.Content)
		}
	}
	if cleaned := sanitizeReply("[ILA AI -> sikepalabiru]: ILA AI di sini."); cleaned != "ILA AI di sini." {
		t.Fatalf("sanitizeReply gagal membersihkan prefix speaker: %q", cleaned)
	}

	// Lewat idle 2 jam -> reset bersih dengan sessionID baru.
	oldSession := snap.SessionID
	cur = cur.Add(3 * time.Hour)
	resetSnap := store.Snapshot("ch-shared")
	if len(resetSnap.Turns) != 0 || resetSnap.RollingSummary != "" || resetSnap.SessionID == oldSession {
		t.Fatalf("idle reset gagal: %+v", resetSnap)
	}
}

func TestResponderV2_QueueFullReactsWait(t *testing.T) {
	api := newRecordingDiscordAPI()
	block := make(chan struct{})
	started := make(chan struct{}, 2)

	llm := &scriptableToolLLM{
		completeFn: func(ctx context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
			started <- struct{}{}
			<-block
			return &assistant.ChatResult{Content: "ok", FinishReason: "stop"}, nil
		},
	}

	r, err := NewResponder(api, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), Config{
		AllowedChannels: []string{"ch-1"},
		MaxConcurrency:  1,
		MaxQueueSize:    1, // total kapasitas 2 (1 aktif + 1 antre)
		ToolLLM:         llm,
		Model:           "deepseek/deepseek-v4.1-flash",
	})
	if err != nil {
		t.Fatalf("NewResponder error: %v", err)
	}

	var wg sync.WaitGroup
	for i := 1; i <= 2; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			r.HandleMessage(context.Background(), "bot-1", IncomingMessage{
				ID:             fmt.Sprintf("q-%d", idx),
				ChannelID:      "ch-1",
				AuthorID:       fmt.Sprintf("u-%d", idx),
				AuthorUsername: fmt.Sprintf("user%d", idx),
				Content:        "<@bot-1> tes",
				Mentions:       []string{"bot-1"},
			})
		}(i)
	}
	<-started
	time.Sleep(25 * time.Millisecond)

	// Permintaan ke-3 harus langsung ditolak reaksi jam pasir karena 1 aktif + 1 antre penuh.
	r.HandleMessage(context.Background(), "bot-1", IncomingMessage{
		ID:             "q-3",
		ChannelID:      "ch-1",
		AuthorID:       "u-3",
		AuthorUsername: "user3",
		Content:        "<@bot-1> tes penuh",
		Mentions:       []string{"bot-1"},
	})

	close(block)
	wg.Wait()

	api.mu.Lock()
	defer api.mu.Unlock()
	hasQueueFull := false
	hasQueuedWait := false
	for _, rx := range api.reactions {
		if rx == "q-3:"+queueFullDropReaction {
			hasQueueFull = true
		}
		if strings.HasSuffix(rx, ":"+queueWaitingReaction) {
			hasQueuedWait = true
		}
	}
	if !hasQueueFull {
		t.Fatalf("diharapkan q-3 mendapat reaksi penuh %s, dapat: %v", queueFullDropReaction, api.reactions)
	}
	if !hasQueuedWait || len(api.removedReactions) != 1 || !strings.HasSuffix(api.removedReactions[0], ":"+queueWaitingReaction) {
		t.Fatalf("pesan antre harus dapat %s lalu dihapus setelah selesai, added=%v removed=%v", queueWaitingReaction, api.reactions, api.removedReactions)
	}
	if len(api.repliesByID) != 2 {
		t.Fatalf("diharapkan 2 balasan selesai, dapat %d", len(api.repliesByID))
	}
}

func TestFetchChartCandles_HistoricalLimitAndOutOfRange(t *testing.T) {
	now := time.Date(2026, 12, 11, 14, 5, 0, 0, timezone.WIB)
	var gotFetchLimit int
	exec := newDiscordToolExecutor(nil, func(ctx context.Context, symbol, feed, tf string, limit int) ([]market.Candle, error) {
		gotFetchLimit = limit
		// Simulasikan feed hanya menyediakan 90 menit terakhir (12:35..14:04 WIB).
		out := make([]market.Candle, 90)
		start := now.Add(-90 * time.Minute).Unix()
		for i := range out {
			out[i] = market.Candle{
				Time:  start + int64(i)*60,
				Open:  3660,
				High:  3662,
				Low:   3659,
				Close: 3661,
			}
		}
		return out, nil
	}, nil, timezone.WIB, func() time.Time { return now })

	// 11:50 WIB (135 menit lalu) -> fetchLimit harus dinamis (>120) dan jika feed cuma punya 12:35..14:04 wajib out_of_range.
	res := exec.Execute(context.Background(), "fetch_chart_candles", `{"symbol":"XAUUSD","timeframe":"M1","around_time_wib":"2026-12-11 11:50","limit":30}`)
	if gotFetchLimit < 200 {
		t.Fatalf("fetchLimit historis M1 135m lalu harus >= 200, dapat %d", gotFetchLimit)
	}
	var payload map[string]any
	if err := json.Unmarshal([]byte(res.OutputJSON), &payload); err != nil {
		t.Fatalf("gagal parse json: %v", err)
	}
	if payload["ok"] != false || payload["out_of_range"] != true {
		t.Fatalf("harus mengembalikan ok=false & out_of_range=true saat jam di luar feed, dapat: %s", res.OutputJSON)
	}

	// 13:30 WIB berada di dalam rentang 12:35..14:04 -> harus ok=true dan memuat window_from_wib/window_to_wib.
	resIn := exec.Execute(context.Background(), "fetch_chart_candles", `{"symbol":"XAUUSD","timeframe":"M1","around_time_wib":"2026-12-11 13:30","limit":20}`)
	var inPayload map[string]any
	if err := json.Unmarshal([]byte(resIn.OutputJSON), &inPayload); err != nil {
		t.Fatalf("gagal parse json: %v", err)
	}
	if inPayload["ok"] != true || inPayload["window_from_wib"] == "" || inPayload["window_to_wib"] == "" {
		t.Fatalf("jam dalam rentang harus sukses dengan metadata window, dapat: %s", resIn.OutputJSON)
	}
}

func TestShouldReattachLastChart(t *testing.T) {
	last := &chartContext{
		Author:     "rynv",
		Attachment: &discord.ChannelAttachment{URL: "https://cdn.discordapp.com/attachments/1/2/chart.png", ContentType: "image/png"},
	}
	if !shouldReattachLastChart("rynv", "tapi itu seperti ftm kuliat, tipe brp?", last) {
		t.Fatalf("follow-up FTM/tipe oleh pengirim sama harus re-attach chart terakhir")
	}
	if shouldReattachLastChart("memberlain", "tapi itu seperti ftm kuliat", last) {
		t.Fatalf("member berbeda tidak boleh ikut me-reattach chart orang lain")
	}
	if shouldReattachLastChart("rynv", "bedah Call #03 dong", last) {
		t.Fatalf("pertanyaan Call #03 tidak boleh me-reattach chart lama")
	}
}

func TestToIndicatorCandlesClosedAtWeekend(t *testing.T) {
	// Candle H4 Jumat 17:00 UTC (tutup 21:00 UTC).
	friOpen := time.Date(2026, 11, 13, 17, 0, 0, 0, time.UTC)
	src := []market.Candle{
		{Time: friOpen.Add(-4 * time.Hour).Unix(), Open: 1, High: 2, Low: 1, Close: 2},
		{Time: friOpen.Unix(), Open: 2, High: 3, Low: 2, Close: 2.5},
	}
	runningNow := friOpen.Add(2 * time.Hour)
	gotRunning := toIndicatorCandles(src, "H4", runningNow)
	if !gotRunning[0].IsClosed || gotRunning[1].IsClosed {
		t.Fatalf("saat bar berjalan: got IsClosed=[%v,%v], ingin [true,false]", gotRunning[0].IsClosed, gotRunning[1].IsClosed)
	}

	weekendNow := time.Date(2026, 11, 14, 10, 0, 0, 0, time.UTC)
	gotWeekend := toIndicatorCandles(src, "H4", weekendNow)
	if !gotWeekend[0].IsClosed || !gotWeekend[1].IsClosed {
		t.Fatalf("saat akhir pekan: got IsClosed=[%v,%v], ingin [true,true]", gotWeekend[0].IsClosed, gotWeekend[1].IsClosed)
	}
}

func TestResponderV2_StripsLeakedDSMLRecoversAndHandlesTimeout(t *testing.T) {
	t.Run("DSML leak in tool and final round triggers recovery", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		var callCount atomic.Int32
		var toolHistoryContent string
		llm := &scriptableToolLLM{
			completeFn: func(ctx context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
				n := callCount.Add(1)
				switch n {
				case 1:
					return &assistant.ChatResult{
						FinishReason: "tool_calls",
						Content:      `<｜DSML｜function_calls><｜DSML｜invoke name="get_channel_signals"></｜DSML｜invoke></｜DSML｜function_calls>`,
						ToolCalls: []assistant.ToolCall{{
							ID:       "tc_1",
							Type:     "function",
							Function: assistant.ToolCallFunction{Name: "get_channel_signals", Arguments: `{"limit":5}`},
						}},
						MarkupLeaked: true,
					}, nil
				case 2:
					for _, m := range req.Messages {
						if m.Role == "assistant" && len(m.ToolCalls) > 0 {
							toolHistoryContent = m.Content
						}
					}
					// Bocor DSML murni di ronde final -> harus memicu recovery retry 1x.
					return &assistant.ChatResult{
						FinishReason: "stop",
						Content:      `<｜DSML｜function_calls><｜DSML｜invoke name="evaluate_ila2_setup"><｜DSML｜parameter name="symbol">XAUUSD</｜DSML｜parameter></｜DSML｜invoke></｜DSML｜function_calls>`,
						MarkupLeaked: true,
					}, nil
				default:
					return &assistant.ChatResult{
						FinishReason: "stop",
						Content:      "<think>ringkas aja</think>Belum ada setup valid di XAUUSD bro.",
						MarkupLeaked: true,
					}, nil
				}
			},
		}

		r, err := NewResponder(api, &fakeSignalDetailRepo{}, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), Config{
			AllowedChannels: []string{"ch-1"},
			ToolLLM:         llm,
			Model:           "deepseek/deepseek-v4.1-flash",
		})
		if err != nil {
			t.Fatalf("NewResponder error: %v", err)
		}

		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{
			ID:             "m-dsml",
			ChannelID:      "ch-1",
			AuthorID:       "u-1",
			AuthorUsername: "trader",
			Content:        "<@bot-1> cek xau",
			Mentions:       []string{"bot-1"},
		})

		if toolHistoryContent != "" {
			t.Fatalf("Content pada pesan assistant tool-call harus kosong, dapat: %q", toolHistoryContent)
		}
		reply := api.repliesByID["m-dsml"]
		if strings.Contains(reply, "DSML") || strings.Contains(reply, "think") {
			t.Fatalf("balasan Discord masih bocor markup: %q", reply)
		}
		if reply != "Belum ada setup valid di XAUUSD bro." {
			t.Fatalf("balasan tidak sesuai: %q", reply)
		}
	})

	t.Run("Final round flattens tool history and hard-rejects DSML even with residual text", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		var callCount atomic.Int32
		var finalRoundHasToolMsg bool
		var finalRoundHasFlattenedData bool
		var finalRoundToolsCount int
		llm := &scriptableToolLLM{
			completeFn: func(ctx context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
				n := callCount.Add(1)
				switch n {
				case 1:
					return &assistant.ChatResult{
						FinishReason: "tool_calls",
						ToolCalls: []assistant.ToolCall{{
							ID:       "tc_1",
							Type:     "function",
							Function: assistant.ToolCallFunction{Name: "get_channel_signals", Arguments: `{"limit":15}`},
						}},
					}, nil
				case 2:
					return &assistant.ChatResult{
						FinishReason: "tool_calls",
						ToolCalls: []assistant.ToolCall{{
							ID:       "tc_2",
							Type:     "function",
							Function: assistant.ToolCallFunction{Name: "get_channel_signals", Arguments: `{"date_wib":"2026-12-15","limit":15}`},
						}},
					}, nil
				case 3:
					// Putaran terakhir (round 3): tools harus nil dan pesan sudah di-flatten tanpa tool/tool_calls.
					finalRoundToolsCount = len(req.Tools)
					for _, m := range req.Messages {
						if m.Role == "tool" || len(m.ToolCalls) > 0 {
							finalRoundHasToolMsg = true
						}
						if m.Role == "user" && strings.Contains(m.Content, "[DATA_TOOL_FINAL_SUDAH_LENGKAP]") && strings.Contains(m.Content, "available_dates") {
							finalRoundHasFlattenedData = true
						}
					}
					// Simulasikan DSML bocor dengan sisa teks pendek "2026 15" (insiden 19 Des).
					return &assistant.ChatResult{
						FinishReason: "stop",
						Content:      "2026 15",
						MarkupLeaked: true,
						DSMLLeaked:   true,
						LeakedSample: `<｜DSML｜ calls> <｜DSML｜ parameter name="date_wib">2026</｜DSML｜ parameter>`,
					}, nil
				default:
					// Recovery retry pun masih bocor DSML -> harus hard-reject ke pesan ramah ngadat.
					return &assistant.ChatResult{
						FinishReason: "stop",
						Content:      "sisa sampah",
						MarkupLeaked: true,
						DSMLLeaked:   true,
					}, nil
				}
			},
		}

		r, err := NewResponder(api, &fakeSignalDetailRepo{}, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), Config{
			AllowedChannels: []string{"ch-1"},
			ToolLLM:         llm,
			Model:           "deepseek/deepseek-v4.1-flash",
		})
		if err != nil {
			t.Fatalf("NewResponder error: %v", err)
		}

		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{
			ID:             "m-dsml-hardreject",
			ChannelID:      "ch-1",
			AuthorID:       "u-3",
			AuthorUsername: "sikepalabiru",
			Content:        "<@bot-1> rekap sinyal minggu ini",
			Mentions:       []string{"bot-1"},
		})

		if finalRoundToolsCount != 0 {
			t.Fatalf("Tools di round terakhir harus 0, dapat: %d", finalRoundToolsCount)
		}
		if finalRoundHasToolMsg {
			t.Fatalf("round terakhir tidak boleh masih mengirim role=tool / ToolCalls mentah")
		}
		if !finalRoundHasFlattenedData {
			t.Fatalf("round terakhir harus berisi [DATA_TOOL_FINAL_SUDAH_LENGKAP] beserta available_dates")
		}
		reply := api.repliesByID["m-dsml-hardreject"]
		if strings.Contains(reply, "2026 15") || strings.Contains(reply, "sisa sampah") {
			t.Fatalf("sisa teks DSML tidak boleh lolos ke Discord, dapat: %q", reply)
		}
		if !strings.Contains(strings.ToLower(reply), "ngadat") {
			t.Fatalf("diharapkan pesan fallback ramah saat DSML gagal recovery, dapat: %q", reply)
		}
	})

	t.Run("Timeout returns friendly timeout message", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		llm := &scriptableToolLLM{
			completeFn: func(ctx context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
				return nil, fmt.Errorf("menghubungi commandcode: %w", context.DeadlineExceeded)
			},
		}
		r, err := NewResponder(api, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), Config{
			AllowedChannels: []string{"ch-1"},
			ToolLLM:         llm,
			Model:           "deepseek/deepseek-v4.1-flash",
		})
		if err != nil {
			t.Fatalf("NewResponder error: %v", err)
		}
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{
			ID:             "m-timeout",
			ChannelID:      "ch-1",
			AuthorID:       "u-2",
			AuthorUsername: "trader2",
			Content:        "<@bot-1> halo",
			Mentions:       []string{"bot-1"},
		})
		reply := api.repliesByID["m-timeout"]
		if !strings.Contains(strings.ToLower(reply), "timeout") {
			t.Fatalf("diharapkan pesan timeout ramah, dapat: %q", reply)
		}
	})
}
