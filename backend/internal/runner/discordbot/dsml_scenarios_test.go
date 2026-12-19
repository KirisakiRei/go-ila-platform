package discordbot

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"ila/backend/internal/assistant"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/timezone"
)

type multiDateSignalRepo struct {
	rows []repository.DiscordBroadcastView
}

func (m *multiDateSignalRepo) FindSignalByBroadcastMessageID(_ context.Context, _ string) (*model.Signal, error) {
	return nil, nil
}
func (m *multiDateSignalRepo) ListRecent(_ context.Context, _ int) ([]repository.DiscordBroadcastView, error) {
	return m.rows, nil
}

// TestDSMLScenarios_061To080 menjalankan 20 skenario uji (S061-S080) end-to-end
// untuk Discord Responder V2, get_channel_signals, flattening round akhir,
// hard-reject DSML, dan integrasi CommandCode NDJSON real.
func TestDSMLScenarios_061To080(t *testing.T) {
	newTestResponder := func(t *testing.T, api *recordingDiscordAPI, sig SignalLookup, llm assistant.LLMClient) *Responder {
		t.Helper()
		r, err := NewResponder(api, sig, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), Config{
			AllowedChannels: []string{"ch-1"},
			ToolLLM:         llm,
			Model:           "deepseek/deepseek-v4.1-flash",
		})
		if err != nil {
			t.Fatalf("NewResponder error: %v", err)
		}
		return r
	}

	sampleRows := []repository.DiscordBroadcastView{
		{SignalID: "s1", DailySeq: 1, SentDate: "2026-12-18", SentAt: time.Date(2026, 12, 18, 8, 0, 0, 0, time.UTC), Symbol: "XAUUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", EvalStatus: "TP", EvalRLower: 2.5},
		{SignalID: "s2", DailySeq: 2, SentDate: "2026-12-17", SentAt: time.Date(2026, 12, 17, 10, 0, 0, 0, time.UTC), Symbol: "BTCUSDT", Direction: "SELL", Htf: "H1", Ltf: "M5", EvalStatus: "SL", EvalRLower: -1.0},
		{SignalID: "s3", DailySeq: 1, SentDate: "2026-12-15", SentAt: time.Date(2026, 12, 15, 11, 0, 0, 0, time.UTC), Symbol: "XAUUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", EvalStatus: "TP", EvalRLower: 3.0},
	}

	t.Run("S061_replay_c5ca6971_round3_flattened_answers_cleanly", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		var n atomic.Int32
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
				switch n.Add(1) {
				case 1:
					return &assistant.ChatResult{FinishReason: "tool_calls", ToolCalls: []assistant.ToolCall{{ID: "1", Type: "function", Function: assistant.ToolCallFunction{Name: "get_channel_signals", Arguments: `{"limit":15}`}}}}, nil
				case 2:
					return &assistant.ChatResult{FinishReason: "tool_calls", ToolCalls: []assistant.ToolCall{
						{ID: "2", Type: "function", Function: assistant.ToolCallFunction{Name: "get_channel_signals", Arguments: `{"date_wib":"2026-12-15","limit":15}`}},
						{ID: "3", Type: "function", Function: assistant.ToolCallFunction{Name: "get_channel_signals", Arguments: `{"date_wib":"2026-12-14","limit":15}`}},
					}}, nil
				default:
					if len(req.Tools) != 0 {
						t.Fatalf("R3 tools harus nil")
					}
					for _, m := range req.Messages {
						if m.Role == "tool" || len(m.ToolCalls) > 0 {
							t.Fatalf("R3 tidak boleh berisi tool/ToolCalls mentah")
						}
					}
					return &assistant.ChatResult{FinishReason: "stop", Content: "Rekap 15-18 Des: 2 TP, 1 SL, net +4.5R bro."}, nil
				}
			},
		}
		r := newTestResponder(t, api, &multiDateSignalRepo{rows: sampleRows}, llm)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m61", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "sikepalabiru", Content: "<@bot-1> rekap sinyal", Mentions: []string{"bot-1"}})
		if api.repliesByID["m61"] != "Rekap 15-18 Des: 2 TP, 1 SL, net +4.5R bro." {
			t.Fatalf("balasan salah: %q", api.repliesByID["m61"])
		}
	})

	t.Run("S062_replay_c5ca6971_r3_dsml_recovers_cleanly", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		var n atomic.Int32
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
				switch n.Add(1) {
				case 1:
					return &assistant.ChatResult{FinishReason: "tool_calls", ToolCalls: []assistant.ToolCall{{ID: "1", Type: "function", Function: assistant.ToolCallFunction{Name: "get_channel_signals", Arguments: `{"limit":15}`}}}}, nil
				case 2:
					return &assistant.ChatResult{FinishReason: "tool_calls", ToolCalls: []assistant.ToolCall{{ID: "2", Type: "function", Function: assistant.ToolCallFunction{Name: "get_channel_signals", Arguments: `{"date_wib":"2026-12-15"}`}}}}, nil
				case 3:
					return &assistant.ChatResult{FinishReason: "stop", Content: "2026 15", MarkupLeaked: true, DSMLLeaked: true}, nil
				default:
					return &assistant.ChatResult{FinishReason: "stop", Content: "Pulih: total 3 sinyal terbaru bro."}, nil
				}
			},
		}
		r := newTestResponder(t, api, &multiDateSignalRepo{rows: sampleRows}, llm)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m62", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "sikepalabiru", Content: "<@bot-1> rekap", Mentions: []string{"bot-1"}})
		if api.repliesByID["m62"] != "Pulih: total 3 sinyal terbaru bro." {
			t.Fatalf("recovery gagal: %q", api.repliesByID["m62"])
		}
	})

	t.Run("S063_replay_714d7bf9_double_dsml_hard_rejects_and_skips_memory", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		var n atomic.Int32
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, _ assistant.ChatRequest) (*assistant.ChatResult, error) {
				switch n.Add(1) {
				case 1, 2:
					return &assistant.ChatResult{FinishReason: "tool_calls", ToolCalls: []assistant.ToolCall{{ID: fmt.Sprintf("t%d", n.Load()), Type: "function", Function: assistant.ToolCallFunction{Name: "get_channel_signals", Arguments: `{"limit":15}`}}}}, nil
				default:
					return &assistant.ChatResult{FinishReason: "stop", Content: "2026-12- 15 2026-12- 15 sisa 45 char sampah...", MarkupLeaked: true, DSMLLeaked: true}, nil
				}
			},
		}
		r := newTestResponder(t, api, &multiDateSignalRepo{rows: sampleRows}, llm)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m63", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "sikepalabiru", Content: "<@bot-1> rekap", Mentions: []string{"bot-1"}})
		reply := api.repliesByID["m63"]
		if !strings.Contains(strings.ToLower(reply), "ngadat") || strings.Contains(reply, "2026-12-") {
			t.Fatalf("harus fallback ngadat tanpa teks sampah, dapat: %q", reply)
		}
		if snap := r.memory.Snapshot("ch-1"); len(snap.Turns) != 0 {
			t.Fatalf("fallback ngadat tidak boleh disimpan ke memory, turns=%d", len(snap.Turns))
		}
	})

	t.Run("S064_round1_dsml_with_residual_triggers_recovery_success", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		var n atomic.Int32
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, _ assistant.ChatRequest) (*assistant.ChatResult, error) {
				if n.Add(1) == 1 {
					return &assistant.ChatResult{FinishReason: "stop", Content: "15", MarkupLeaked: true, DSMLLeaked: true}, nil
				}
				return &assistant.ChatResult{FinishReason: "stop", Content: "Oke bro, siap bantu!"}, nil
			},
		}
		r := newTestResponder(t, api, nil, llm)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m64", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "t", Content: "<@bot-1> halo", Mentions: []string{"bot-1"}})
		if api.repliesByID["m64"] != "Oke bro, siap bantu!" {
			t.Fatalf("dapat: %q", api.repliesByID["m64"])
		}
	})

	t.Run("S065_round1_double_dsml_returns_ngadat_no_memory", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, _ assistant.ChatRequest) (*assistant.ChatResult, error) {
				return &assistant.ChatResult{FinishReason: "stop", Content: "sampah", MarkupLeaked: true, DSMLLeaked: true}, nil
			},
		}
		r := newTestResponder(t, api, nil, llm)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m65", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "t", Content: "<@bot-1> halo", Mentions: []string{"bot-1"}})
		if !strings.Contains(strings.ToLower(api.repliesByID["m65"]), "ngadat") {
			t.Fatalf("dapat: %q", api.repliesByID["m65"])
		}
		if snap := r.memory.Snapshot("ch-1"); len(snap.Turns) != 0 {
			t.Fatalf("memory harus kosong")
		}
	})

	t.Run("S066_round1_dsml_alongside_valid_tool_call_clears_history_content", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		var n atomic.Int32
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
				if n.Add(1) == 1 {
					return &assistant.ChatResult{
						FinishReason: "tool_calls",
						Content:      `<｜DSML｜ calls>15`,
						MarkupLeaked: true,
						DSMLLeaked:   true,
						ToolCalls:    []assistant.ToolCall{{ID: "tc1", Type: "function", Function: assistant.ToolCallFunction{Name: "get_channel_signals", Arguments: `{"limit":5}`}}},
					}, nil
				}
				for _, m := range req.Messages {
					if m.Role == "assistant" && len(m.ToolCalls) > 0 && m.Content != "" {
						t.Fatalf("assistant tool-call content harus kosong, dapat: %q", m.Content)
					}
				}
				return &assistant.ChatResult{FinishReason: "stop", Content: "Aman bro."}, nil
			},
		}
		r := newTestResponder(t, api, &multiDateSignalRepo{rows: sampleRows}, llm)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m66", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "t", Content: "<@bot-1> cek", Mentions: []string{"bot-1"}})
		if api.repliesByID["m66"] != "Aman bro." {
			t.Fatalf("dapat: %q", api.repliesByID["m66"])
		}
	})

	t.Run("S067_think_block_not_hard_rejected_and_commits_memory", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, _ assistant.ChatRequest) (*assistant.ChatResult, error) {
				return &assistant.ChatResult{FinishReason: "stop", Content: "<think>analisa dulu</think>XAUUSD belum ada C2.", MarkupLeaked: true, DSMLLeaked: false}, nil
			},
		}
		r := newTestResponder(t, api, nil, llm)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m67", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "t", Content: "<@bot-1> xau", Mentions: []string{"bot-1"}})
		if api.repliesByID["m67"] != "XAUUSD belum ada C2." {
			t.Fatalf("think normal seharusnya lolos, dapat: %q", api.repliesByID["m67"])
		}
		if snap := r.memory.Snapshot("ch-1"); len(snap.Turns) != 1 {
			t.Fatalf("jawaban normal harus disimpan ke memory")
		}
	})

	t.Run("S068_unclosed_think_length_cutoff_recovers_flattened", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		var n atomic.Int32
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
				switch n.Add(1) {
				case 1:
					return &assistant.ChatResult{FinishReason: "tool_calls", ToolCalls: []assistant.ToolCall{{ID: "1", Type: "function", Function: assistant.ToolCallFunction{Name: "get_channel_signals", Arguments: `{"limit":5}`}}}}, nil
				case 2:
					return &assistant.ChatResult{FinishReason: "length", Content: "", MarkupLeaked: false}, nil
				default:
					for _, m := range req.Messages {
						if m.Role == "tool" || len(m.ToolCalls) > 0 {
							t.Fatalf("recovery harus sudah ter-flatten")
						}
					}
					return &assistant.ChatResult{FinishReason: "stop", Content: "Pulih dari length cutoff."}, nil
				}
			},
		}
		r := newTestResponder(t, api, &multiDateSignalRepo{rows: sampleRows}, llm)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m68", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "t", Content: "<@bot-1> cek", Mentions: []string{"bot-1"}})
		if api.repliesByID["m68"] != "Pulih dari length cutoff." {
			t.Fatalf("dapat: %q", api.repliesByID["m68"])
		}
	})

	t.Run("S069_vision_images_preserved_through_round3_flatten", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		var n atomic.Int32
		var r3SawImage bool
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
				switch n.Add(1) {
				case 1, 2:
					return &assistant.ChatResult{FinishReason: "tool_calls", ToolCalls: []assistant.ToolCall{{ID: fmt.Sprintf("v%d", n.Load()), Type: "function", Function: assistant.ToolCallFunction{Name: "get_channel_signals", Arguments: `{"limit":5}`}}}}, nil
				default:
					for _, m := range req.Messages {
						if m.Role == "user" && len(m.Images) > 0 {
							r3SawImage = true
						}
					}
					return &assistant.ChatResult{FinishReason: "stop", Content: "Chart valid."}, nil
				}
			},
		}
		r := newTestResponder(t, api, &multiDateSignalRepo{rows: sampleRows}, llm)
		msgs := []assistant.ChatMessage{
			{Role: "system", Content: "sys"},
			{Role: "user", Content: "analisa chart", Images: []assistant.ImagePart{{DataURI: "data:image/png;base64,AAA", MimeType: "image/png"}}},
		}
		out, _, _, err := r.runToolLoop(context.Background(), "req69", "sess69", msgs, true)
		if err != nil || out != "Chart valid." || !r3SawImage {
			t.Fatalf("vision R3 flatten gagal: err=%v out=%q r3SawImage=%v", err, out, r3SawImage)
		}
	})

	t.Run("S070_all_rounds_return_tool_calls_falls_back_cleanly", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, _ assistant.ChatRequest) (*assistant.ChatResult, error) {
				return &assistant.ChatResult{
					FinishReason: "tool_calls",
					Content:      "prolog jangan dikirim",
					ToolCalls:    []assistant.ToolCall{{ID: "t", Type: "function", Function: assistant.ToolCallFunction{Name: "get_channel_signals", Arguments: `{"limit":5}`}}},
				}, nil
			},
		}
		r := newTestResponder(t, api, &multiDateSignalRepo{rows: sampleRows}, llm)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m70", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "t", Content: "<@bot-1> cek", Mentions: []string{"bot-1"}})
		if strings.Contains(api.repliesByID["m70"], "prolog") || !strings.Contains(strings.ToLower(api.repliesByID["m70"]), "ngadat") {
			t.Fatalf("harus fallback ngadat tanpa prolog, dapat: %q", api.repliesByID["m70"])
		}
	})

	t.Run("S071_recovery_timeout_returns_friendly_timeout", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		var n atomic.Int32
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, _ assistant.ChatRequest) (*assistant.ChatResult, error) {
				if n.Add(1) == 1 {
					return &assistant.ChatResult{FinishReason: "stop", Content: "2026", MarkupLeaked: true, DSMLLeaked: true}, nil
				}
				return nil, context.DeadlineExceeded
			},
		}
		r := newTestResponder(t, api, nil, llm)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m71", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "t", Content: "<@bot-1> cek", Mentions: []string{"bot-1"}})
		if !strings.Contains(strings.ToLower(api.repliesByID["m71"]), "timeout") {
			t.Fatalf("harus timeout ramah, dapat: %q", api.repliesByID["m71"])
		}
	})

	t.Run("S072_rate_limit_429_friendly_message", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, _ assistant.ChatRequest) (*assistant.ChatResult, error) {
				return nil, errors.New("upstream commandcode status 429: too many requests")
			},
		}
		r := newTestResponder(t, api, nil, llm)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m72", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "t", Content: "<@bot-1> cek", Mentions: []string{"bot-1"}})
		reply := strings.ToLower(api.repliesByID["m72"])
		if strings.Contains(reply, "commandcode") || strings.Contains(reply, "429") || (!strings.Contains(reply, "padat") && !strings.Contains(reply, "sibuk")) {
			t.Fatalf("pesan 429 tidak sesuai: %q", api.repliesByID["m72"])
		}
	})

	t.Run("S073_upstream_503_masks_commandcode", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, _ assistant.ChatRequest) (*assistant.ChatResult, error) {
				return nil, errors.New("upstream commandcode status 503: bad gateway")
			},
		}
		r := newTestResponder(t, api, nil, llm)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m73", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "t", Content: "<@bot-1> cek", Mentions: []string{"bot-1"}})
		if strings.Contains(strings.ToLower(api.repliesByID["m73"]), "commandcode") {
			t.Fatalf("error internal bocor: %q", api.repliesByID["m73"])
		}
	})

	t.Run("S074_upstream_401_billing_masks_secrets", func(t *testing.T) {
		api := newRecordingDiscordAPI()
		llm := &scriptableToolLLM{
			completeFn: func(_ context.Context, _ assistant.ChatRequest) (*assistant.ChatResult, error) {
				return nil, errors.New("upstream commandcode status 402: insufficient credit bearer secret")
			},
		}
		r := newTestResponder(t, api, nil, llm)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m74", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "t", Content: "<@bot-1> cek", Mentions: []string{"bot-1"}})
		low := strings.ToLower(api.repliesByID["m74"])
		if strings.Contains(low, "bearer") || strings.Contains(low, "credit") || strings.Contains(low, "402") {
			t.Fatalf("detail billing/auth bocor: %q", api.repliesByID["m74"])
		}
	})

	t.Run("S075_tool_get_channel_signals_returns_available_dates", func(t *testing.T) {
		exec := newDiscordToolExecutor(&multiDateSignalRepo{rows: sampleRows}, nil, nil, timezone.WIB, func() time.Time {
			return time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
		})
		res := exec.Execute(context.Background(), "get_channel_signals", `{"limit":15}`)
		if !res.OK {
			t.Fatalf("tool gagal: %s", res.ErrMsg)
		}
		var out map[string]any
		if err := json.Unmarshal([]byte(res.OutputJSON), &out); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if out["date_basis"] != "trading_day_ny_1800_reset" || out["total_loaded"] != float64(3) {
			t.Fatalf("metadata tidak sesuai: %+v", out)
		}
		dates, _ := out["available_dates"].([]any)
		if len(dates) != 3 || dates[0] != "2026-12-18" || dates[2] != "2026-12-15" {
			t.Fatalf("available_dates salah: %+v", out["available_dates"])
		}
	})

	t.Run("S076_tool_get_channel_signals_empty_date_returns_empty_array_and_available_dates", func(t *testing.T) {
		exec := newDiscordToolExecutor(&multiDateSignalRepo{rows: sampleRows}, nil, nil, timezone.WIB, func() time.Time {
			return time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
		})
		res := exec.Execute(context.Background(), "get_channel_signals", `{"date_wib":"2026-12-01","limit":15}`)
		if !res.OK || !strings.Contains(res.OutputJSON, `"calls":[]`) || !strings.Contains(res.OutputJSON, `"available_dates":["2026-12-18","2026-12-17","2026-12-15"]`) {
			t.Fatalf("output tanggal kosong salah: %s", res.OutputJSON)
		}
	})

	t.Run("S077_tool_get_channel_signals_symbol_and_status_filter_keeps_available_dates", func(t *testing.T) {
		exec := newDiscordToolExecutor(&multiDateSignalRepo{rows: sampleRows}, nil, nil, timezone.WIB, func() time.Time {
			return time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
		})
		res := exec.Execute(context.Background(), "get_channel_signals", `{"symbol":"XAUUSD","status":"TP"}`)
		if !res.OK || !strings.Contains(res.OutputJSON, `"matched_total":2`) || !strings.Contains(res.OutputJSON, `"available_dates"`) {
			t.Fatalf("filter salah: %s", res.OutputJSON)
		}
	})

	t.Run("S078_tool_get_channel_signals_early_morning_wib_trading_day_basis", func(t *testing.T) {
		// 2026-12-19 02:00 WIB = 2026-12-18 19:00 UTC = 2026-12-18 14:00 NY -> TradingDayKey = 2026-12-18
		earlyWIB := time.Date(2026, 12, 18, 19, 0, 0, 0, time.UTC)
		exec := newDiscordToolExecutor(&multiDateSignalRepo{rows: sampleRows}, nil, nil, timezone.WIB, func() time.Time { return earlyWIB })
		res := exec.Execute(context.Background(), "get_channel_signals", `{"limit":10}`)
		if !res.OK || !strings.Contains(res.OutputJSON, `"today_wib":"2026-12-18"`) || !strings.Contains(res.OutputJSON, `"today_calls":1`) {
			t.Fatalf("trading day key 02:00 WIB tidak konsisten: %s", res.OutputJSON)
		}
	})

	t.Run("S079_e2e_discord_with_real_commandcode_ndjson_dsml_recovers", func(t *testing.T) {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			switch calls.Add(1) {
			case 1:
				fmt.Fprintln(w, `{"type":"tool-call","toolCallId":"tc1","toolName":"get_channel_signals","input":{"limit":15}}`)
				fmt.Fprintln(w, `{"type":"finish","finishReason":"tool-calls"}`)
			case 2:
				fmt.Fprintln(w, `{"type":"text-delta","delta":"<｜DSML｜ calls> <｜DSML｜ invoke<｜DSML｜ invoke name=\"get_channel_signals\"> <｜DSML｜ parameter<｜DSML｜ parameter name=\"date_wib\">2026</｜DSML｜ parameter>"}`)
				fmt.Fprintln(w, `{"type":"finish","finishReason":"stop"}`)
			default:
				fmt.Fprintln(w, `{"type":"text-delta","delta":"Data tersedia untuk 18, 17, dan 15 Des bro."}`)
				fmt.Fprintln(w, `{"type":"finish","finishReason":"stop"}`)
			}
		}))
		defer srv.Close()

		api := newRecordingDiscordAPI()
		cc := assistant.NewCommandCodeClient(assistant.ClientConfig{BaseURL: srv.URL, APIKey: "k"})
		r := newTestResponder(t, api, &multiDateSignalRepo{rows: sampleRows}, cc)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m79", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "sikepalabiru", Content: "<@bot-1> cek", Mentions: []string{"bot-1"}})
		if api.repliesByID["m79"] != "Data tersedia untuk 18, 17, dan 15 Des bro." {
			t.Fatalf("E2E CommandCode recovery gagal: %q", api.repliesByID["m79"])
		}
	})

	t.Run("S080_e2e_discord_with_real_commandcode_double_dsml_hard_rejects", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			fmt.Fprintln(w, `{"type":"text-delta","delta":"<｜DSML｜ calls> <｜DSML｜ parameter name=\"date_wib\">2026-12-</｜DSML｜ parameter> <｜DSML｜ parameter name=\"limit\">15</｜DSML｜ parameter>"}`)
			fmt.Fprintln(w, `{"type":"finish","finishReason":"stop"}`)
		}))
		defer srv.Close()

		api := newRecordingDiscordAPI()
		cc := assistant.NewCommandCodeClient(assistant.ClientConfig{BaseURL: srv.URL, APIKey: "k"})
		r := newTestResponder(t, api, &multiDateSignalRepo{rows: sampleRows}, cc)
		r.HandleMessage(context.Background(), "bot-1", IncomingMessage{ID: "m80", ChannelID: "ch-1", AuthorID: "u1", AuthorUsername: "sikepalabiru", Content: "<@bot-1> cek", Mentions: []string{"bot-1"}})
		reply := api.repliesByID["m80"]
		if strings.Contains(reply, "2026") || strings.Contains(reply, "15") || !strings.Contains(strings.ToLower(reply), "ngadat") {
			t.Fatalf("E2E CommandCode double DSML bocor: %q", reply)
		}
	})
}
