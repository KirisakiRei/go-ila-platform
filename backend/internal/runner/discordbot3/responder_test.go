package discordbot3

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/google/uuid"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	"ila-strategy/ila3"

	"ila/backend/internal/assistant"
	"ila/backend/internal/discord"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/timezone"
)

type fakeDiscordAPI struct {
	mu        sync.Mutex
	replies   []sentReply
	reactions []string
}

type sentReply struct {
	ChannelID string
	ReplyToID string
	Content   string
}

func (f *fakeDiscordAPI) TriggerTyping(ctx context.Context, channelID string) error {
	return nil
}

func (f *fakeDiscordAPI) SendChannelReply(ctx context.Context, channelID, replyToMessageID, content string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.replies = append(f.replies, sentReply{
		ChannelID: channelID,
		ReplyToID: replyToMessageID,
		Content:   content,
	})
	return nil
}

func (f *fakeDiscordAPI) FetchChannelMessage(ctx context.Context, channelID, messageID string) (*discord.ChannelMessage, error) {
	return nil, nil
}

func (f *fakeDiscordAPI) AddReaction(ctx context.Context, channelID, messageID, emoji string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reactions = append(f.reactions, emoji)
	return nil
}

func (f *fakeDiscordAPI) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.replies)
}

func (f *fakeDiscordAPI) last() sentReply {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.replies[len(f.replies)-1]
}

type fakeLLMClient struct {
	mu    sync.Mutex
	calls int
	reply string
}

func (f *fakeLLMClient) Complete(ctx context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	return &assistant.ChatResult{Content: f.reply}, nil
}

func (f *fakeLLMClient) Stream(ctx context.Context, req assistant.ChatRequest, onDelta func(text string) error) (*assistant.ChatResult, error) {
	return f.Complete(ctx, req)
}

func discardLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestResponderAccessGuardsAndTriggers(t *testing.T) {
	ctx := context.Background()
	const botID = "1586694585764286638"
	const chID = "1586696010028154900"
	const headRole = "999000111"

	t.Run("channel and role allowlist guard", func(t *testing.T) {
		api := &fakeDiscordAPI{}
		llm := &fakeLLMClient{reply: "Hasil analisa ILA 3.0 siap."}
		r, err := NewResponder(api, nil, discardLogger(), Config{
			AllowedChannels: []string{chID},
			AllowedRoles:    []string{headRole},
			Cooldown:        time.Millisecond,
			SystemPrompt:    "test prompt",
			ToolLLM:         llm,
			Model:           "test-model",
		})
		if err != nil {
			t.Fatalf("NewResponder: %v", err)
		}

		// Channel tidak diizinkan -> abaikan.
		r.HandleMessage(ctx, botID, IncomingMessage{
			ID:             "m1",
			ChannelID:      "other-ch",
			Content:        "<@" + botID + "> cek XAUUSD",
			AuthorID:       "u1",
			AuthorUsername: "head1",
			MemberRoles:    []string{headRole},
			Mentions:       []string{botID},
		})
		if api.count() != 0 {
			t.Fatalf("channel non-allowlist seharusnya diabaikan, dapat %d balasan", api.count())
		}

		// Role tidak cocok -> abaikan.
		r.HandleMessage(ctx, botID, IncomingMessage{
			ID:             "m2",
			ChannelID:      chID,
			Content:        "<@" + botID + "> cek XAUUSD",
			AuthorID:       "u2",
			AuthorUsername: "member1",
			MemberRoles:    []string{"other-role"},
			Mentions:       []string{botID},
		})
		if api.count() != 0 {
			t.Fatalf("role non-allowlist seharusnya diabaikan, dapat %d balasan", api.count())
		}

		// Channel + role cocok -> balas via LLM.
		r.HandleMessage(ctx, botID, IncomingMessage{
			ID:             "m3",
			ChannelID:      chID,
			Content:        "<@" + botID + "> cek XAUUSD daily",
			AuthorID:       "u1",
			AuthorUsername: "head1",
			MemberRoles:    []string{headRole},
			Mentions:       []string{botID},
		})
		if api.count() != 1 || llm.calls != 1 {
			t.Fatalf("diharapkan 1 balasan & 1 panggilan LLM, dapat reply=%d llm=%d", api.count(), llm.calls)
		}
	})

	t.Run("empty roles allowlist, reply trigger, and empty mention greeting", func(t *testing.T) {
		api := &fakeDiscordAPI{}
		llm := &fakeLLMClient{reply: "Konfirmasi reply OK."}
		r, err := NewResponder(api, nil, discardLogger(), Config{
			AllowedChannels: []string{chID},
			Cooldown:        time.Millisecond,
			SystemPrompt:    "test prompt",
			ToolLLM:         llm,
			Model:           "test-model",
		})
		if err != nil {
			t.Fatalf("NewResponder: %v", err)
		}

		// Mention kosong -> sapaan cepat tanpa memanggil LLM.
		r.HandleMessage(ctx, botID, IncomingMessage{
			ID:             "m4",
			ChannelID:      chID,
			Content:        "<@" + botID + ">",
			AuthorID:       "u1",
			AuthorUsername: "owner",
			Mentions:       []string{botID},
		})
		if api.count() != 1 || llm.calls != 0 {
			t.Fatalf("mention kosong harus balas sapaan tanpa LLM, reply=%d llm=%d", api.count(), llm.calls)
		}
		if !strings.Contains(api.last().Content, "ILA AI 3.0") {
			t.Fatalf("sapaan tidak menyebut ILA AI 3.0: %q", api.last().Content)
		}

		time.Sleep(5 * time.Millisecond)

		// Reply ke pesan bot tanpa mention eksplisit tetap memicu bot.
		r.HandleMessage(ctx, botID, IncomingMessage{
			ID:                  "m5",
			ChannelID:           chID,
			Content:             "lanjut cek CISD M15-nya",
			AuthorID:            "u1",
			AuthorUsername:      "owner",
			ReferencedMessageID: "bot-msg-1",
			ReferencedMessage: &discord.ChannelMessage{
				ID:      "bot-msg-1",
				Author:  discord.ChannelAuthor{ID: botID},
				Content: "Analisa HTF sebelumnya",
			},
		})
		if api.count() != 2 || llm.calls != 1 {
			t.Fatalf("reply ke pesan bot seharusnya memicu LLM, reply=%d llm=%d", api.count(), llm.calls)
		}
	})
}

func TestToolEvaluateILA3Setup(t *testing.T) {
	now := time.Date(2026, 12, 27, 14, 0, 0, 0, time.UTC)

	fetcher := func(ctx context.Context, symbol, feed, tf string, limit int) ([]market.Candle, error) {
		step := time.Hour
		if tf == "1D" {
			step = 24 * time.Hour
		}
		count := 30
		if tf == "60" {
			count = 80
		}
		out := make([]market.Candle, 0, count)
		base := 2650.0
		for i := 0; i < count; i++ {
			ts := now.Add(-time.Duration(count-i) * step).Unix()
			open := base + float64(i%5)
			closePx := open + 2.5
			if i%3 == 0 {
				closePx = open - 2.0
			}
			high := max(open, closePx) + 1.5
			low := min(open, closePx) - 1.5
			out = append(out, market.Candle{
				Time:  ts,
				Open:  open,
				High:  high,
				Low:   low,
				Close: closePx,
			})
		}
		return out, nil
	}

	exec := newDiscord3ToolExecutor(nil, fetcher, nil, timezone.WIB, func() time.Time { return now })
	res := exec.Execute(context.Background(), "evaluate_ila3_setup", `{"symbol":"XAUUSD","htf":"D"}`)
	if !res.OK {
		t.Fatalf("evaluate_ila3_setup gagal: %s", res.OutputJSON)
	}

	var parsed map[string]any
	if err := json.Unmarshal([]byte(res.OutputJSON), &parsed); err != nil {
		t.Fatalf("unmarshal hasil tool: %v", err)
	}
	if parsed["engine_version"] != ila3.Version {
		t.Fatalf("engine_version=%v, want %s", parsed["engine_version"], ila3.Version)
	}
	if parsed["htf"] != "D" || parsed["ltf"] != "H1" {
		t.Fatalf("pair TF tidak sesuai: htf=%v ltf=%v", parsed["htf"], parsed["ltf"])
	}
	if strings.TrimSpace(parsed["status"].(string)) == "" {
		t.Fatalf("status evaluator kosong: %s", res.OutputJSON)
	}
	if strings.TrimSpace(parsed["quarter_info"].(string)) == "" {
		t.Fatalf("quarter_info kosong: %s", res.OutputJSON)
	}

	// Mode historis via as_of_time_wib harus memotong candle di titik waktu tersebut
	// tanpa membocorkan candle masa depan.
	histRes := exec.Execute(context.Background(), "evaluate_ila3_setup", `{"symbol":"XAUUSD","htf":"D","as_of_time_wib":"2026-12-27 16:00"}`)
	if !histRes.OK {
		t.Fatalf("evaluate_ila3_setup historis gagal: %s", histRes.OutputJSON)
	}
	var histParsed map[string]any
	if err := json.Unmarshal([]byte(histRes.OutputJSON), &histParsed); err != nil {
		t.Fatalf("unmarshal hasil historis: %v", err)
	}
	if histParsed["historical"] != true {
		t.Fatalf("historical=%v, want true", histParsed["historical"])
	}
	if histParsed["eval_wib"] != "2026-12-27 16:00 WIB" {
		t.Fatalf("eval_wib=%v, want 2026-12-27 16:00 WIB", histParsed["eval_wib"])
	}

	// Waktu sebelum rentang candle LTF harus mengembalikan out_of_range=true.
	oorRes := exec.Execute(context.Background(), "evaluate_ila3_setup", `{"symbol":"XAUUSD","htf":"D","as_of_time_wib":"2020-01-01 00:00"}`)
	var oorParsed map[string]any
	if err := json.Unmarshal([]byte(oorRes.OutputJSON), &oorParsed); err != nil {
		t.Fatalf("unmarshal hasil out_of_range: %v", err)
	}
	if oorParsed["out_of_range"] != true {
		t.Fatalf("out_of_range=%v, want true (raw=%s)", oorParsed["out_of_range"], oorRes.OutputJSON)
	}
}

func TestToolFetchChartCandlesValidationAndHistorical(t *testing.T) {
	now := time.Date(2026, 12, 27, 14, 0, 0, 0, timezone.WIB)
	fetcher := func(ctx context.Context, symbol, feed, tf string, limit int) ([]market.Candle, error) {
		out := make([]market.Candle, 0, 10)
		for i := 0; i < 10; i++ {
			ts := now.Add(-time.Duration(10-i) * time.Hour).Unix()
			out = append(out, market.Candle{
				Time:  ts,
				Open:  100 + float64(i),
				High:  102 + float64(i),
				Low:   99 + float64(i),
				Close: 101 + float64(i),
			})
		}
		return out, nil
	}
	exec := newDiscord3ToolExecutor(nil, fetcher, nil, timezone.WIB, func() time.Time { return now })

	for _, amb := range []string{"3M", "1M"} {
		res := exec.Execute(context.Background(), "fetch_chart_candles", `{"symbol":"XAUUSD","timeframe":"`+amb+`"}`)
		if res.OK {
			t.Fatalf("timeframe ambigu %s seharusnya ditolak", amb)
		}
	}

	okRes := exec.Execute(context.Background(), "fetch_chart_candles", `{"symbol":"XAUUSD","timeframe":"H1","limit":5}`)
	if !okRes.OK {
		t.Fatalf("fetch_chart_candles H1 gagal: %s", okRes.OutputJSON)
	}
	if !strings.Contains(okRes.OutputJSON, `"t_wib"`) || !strings.Contains(okRes.OutputJSON, `"t_ny"`) {
		t.Fatalf("output candle harus menyertakan timestamp t_wib & t_ny: %s", okRes.OutputJSON)
	}

	histRes := exec.Execute(context.Background(), "fetch_chart_candles", `{"symbol":"XAUUSD","timeframe":"H1","around_time_wib":"2020-01-01 10:00"}`)
	if !histRes.OK {
		t.Fatalf("fetch_chart_candles historis seharusnya mengembalikan payload out_of_range, dapat err: %s", histRes.OutputJSON)
	}
	if !strings.Contains(histRes.OutputJSON, `"out_of_range":true`) {
		t.Fatalf("diharapkan out_of_range:true, dapat: %s", histRes.OutputJSON)
	}
}

func TestSignalStoreAndToolsStrictILA3Isolation(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:"+uuid.NewString()+"?mode=memory&cache=shared"), &gorm.Config{
		Logger: gormlogger.Discard,
	})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&model.Signal{}); err != nil {
		t.Fatalf("automigrate Signal: %v", err)
	}

	now := time.Now().UTC()
	rows := []model.Signal{
		{
			SignalID:        "sig-ila2-001",
			Symbol:          "XAUUSD",
			Htf:             "H1",
			Ltf:             "M5",
			StrategyVersion: "ila-2.0",
			Status:          "READY_TO_ENTRY",
			Direction:       "BUY",
			Summary:         "Sinyal ILA 2.0 rahasia tidak boleh bocor ke bot 3.0",
			PublishedAt:     now,
		},
		{
			SignalID:        "sig-ila3-001",
			Symbol:          "XAUUSD",
			Htf:             "D",
			Ltf:             "M15",
			StrategyVersion: "ila-3.0",
			Status:          "WAIT_LTF_CISD",
			Direction:       "SELL",
			QuarterInfo:     "Daily Cycle | Q3 NY",
			SSMTResult:      "SSMT Valid (RnD 2A)",
			Summary:         "HTF ERL Bearish + SSMT valid, menunggu LTF CISD",
			PublishedAt:     now.Add(-time.Minute),
		},
	}
	if err := db.Create(&rows).Error; err != nil {
		t.Fatalf("seed signals: %v", err)
	}

	store := NewSignalStore(db)
	exec := newDiscord3ToolExecutor(store, nil, nil, timezone.WIB, func() time.Time { return now })

	listRes := exec.Execute(context.Background(), "get_ila3_signals", `{"symbol":"XAUUSD"}`)
	if !listRes.OK {
		t.Fatalf("get_ila3_signals gagal: %s", listRes.OutputJSON)
	}
	if !strings.Contains(listRes.OutputJSON, "sig-ila3-001") {
		t.Fatalf("sinyal ila-3.0 tidak ditemukan: %s", listRes.OutputJSON)
	}
	if strings.Contains(listRes.OutputJSON, "sig-ila2-001") {
		t.Fatalf("sinyal ila-2.0 bocor ke hasil get_ila3_signals: %s", listRes.OutputJSON)
	}

	// Meminta langsung signal_id milik ila-2.0 harus dianggap tidak ditemukan.
	detail2 := exec.Execute(context.Background(), "get_ila3_signal_detail", `{"signal_id":"sig-ila2-001"}`)
	if !strings.Contains(detail2.OutputJSON, `"ok":false`) || strings.Contains(detail2.OutputJSON, "sig-ila2-001") {
		t.Fatalf("signal_id ila-2.0 harus dianggap tidak ditemukan: %s", detail2.OutputJSON)
	}

	detail3 := exec.Execute(context.Background(), "get_ila3_signal_detail", `{"signal_id":"sig-ila3-001"}`)
	if !detail3.OK || !strings.Contains(detail3.OutputJSON, `"ok":true`) || !strings.Contains(detail3.OutputJSON, "RnD 2A") {
		t.Fatalf("detail sinyal ila-3.0 tidak sesuai: %s", detail3.OutputJSON)
	}
}

type scriptedLLMClient struct {
	mu       sync.Mutex
	requests []assistant.ChatRequest
	fn       func(callIdx int, req assistant.ChatRequest) (*assistant.ChatResult, error)
}

func (s *scriptedLLMClient) Complete(ctx context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
	s.mu.Lock()
	idx := len(s.requests)
	s.requests = append(s.requests, req)
	fn := s.fn
	s.mu.Unlock()
	return fn(idx, req)
}

func (s *scriptedLLMClient) Stream(ctx context.Context, req assistant.ChatRequest, onDelta func(text string) error) (*assistant.ChatResult, error) {
	return s.Complete(ctx, req)
}

func TestResponderLengthCutoffContinuesPartialReply(t *testing.T) {
	ctx := context.Background()
	const botID = "1586694585764286638"
	const chID = "1586696010028154900"

	api := &fakeDiscordAPI{}
	llm := &scriptedLLMClient{
		fn: func(callIdx int, req assistant.ChatRequest) (*assistant.ChatResult, error) {
			switch callIdx {
			case 0:
				if req.MaxTokens < 4608 {
					t.Errorf("MaxTokens putaran utama terlalu kecil: %d (ingin >= 4608)", req.MaxTokens)
				}
				return &assistant.ChatResult{
					Content:      "Status HTF valid. Karena CISD sudah terkonfirm",
					FinishReason: "length",
				}, nil
			case 1:
				if len(req.Tools) != 0 {
					t.Errorf("continuation tidak boleh membawa tools, dapat %d", len(req.Tools))
				}
				if req.MaxTokens < 6144 {
					t.Errorf("MaxTokens continuation terlalu kecil: %d (ingin >= 6144)", req.MaxTokens)
				}
				return &assistant.ChatResult{
					Content:      "asi di M15, rencana Entry 49700, SL 49950, TP 49200 (RR 1:2).",
					FinishReason: "stop",
				}, nil
			default:
				t.Fatalf("panggilan LLM tak terduga ke-%d", callIdx)
				return nil, nil
			}
		},
	}

	r, err := NewResponder(api, nil, discardLogger(), Config{
		AllowedChannels: []string{chID},
		Cooldown:        time.Millisecond,
		SystemPrompt:    "test prompt",
		ToolLLM:         llm,
		Model:           "deepseek/deepseek-v4.1-flash",
	})
	if err != nil {
		t.Fatalf("NewResponder: %v", err)
	}

	r.HandleMessage(ctx, botID, IncomingMessage{
		ID:             "m-cutoff",
		ChannelID:      chID,
		Content:        "<@" + botID + "> analisa BTCUSDT H4",
		AuthorID:       "u1",
		AuthorUsername: "owner",
		Mentions:       []string{botID},
	})

	if api.count() != 1 {
		t.Fatalf("diharapkan 1 balasan gabungan, dapat %d", api.count())
	}
	want := "Status HTF valid. Karena CISD sudah terkonfirmasi di M15, rencana Entry 49700, SL 49950, TP 49200 (RR 1:2)."
	if got := api.last().Content; got != want {
		t.Fatalf("balasan gabungan tidak sesuai:\ngot:  %q\nwant: %q", got, want)
	}
}

func TestSplitDiscordReplyRespectsLimit(t *testing.T) {
	line := strings.Repeat("A", 120)
	var b strings.Builder
	for i := 0; i < 35; i++ {
		b.WriteString(line)
		b.WriteByte('\n')
	}

	chunks := splitDiscordReply(b.String(), maxDiscordChunkRunes, maxDiscordReplyChunks)
	if len(chunks) != 3 {
		t.Fatalf("diharapkan 3 chunk, dapat %d", len(chunks))
	}
	for i, ch := range chunks {
		if n := len([]rune(ch)); n == 0 || n > maxDiscordChunkRunes {
			t.Fatalf("chunk %d panjang %d melewati batas %d", i+1, n, maxDiscordChunkRunes)
		}
	}
}
