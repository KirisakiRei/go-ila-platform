package assistant

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestCommandCodeClient_PayloadHeadersAndStreamToolCalls(t *testing.T) {
	var seenThreadIDs []string
	var capturedBody map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/alpha/generate" {
			t.Fatalf("path salah: %s", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer user_secret_key_123456" {
			t.Fatalf("auth header salah: %q", r.Header.Get("Authorization"))
		}
		if r.Header.Get("User-Agent") != "cli" {
			t.Fatalf("User-Agent salah: %q", r.Header.Get("User-Agent"))
		}
		if r.Header.Get("x-command-code-version") != "1.96.2" {
			t.Fatalf("x-command-code-version salah: %q", r.Header.Get("x-command-code-version"))
		}
		if r.Header.Get("x-cli-environment") != "production" ||
			r.Header.Get("x-cli-surface") != "cli" ||
			r.Header.Get("x-taste-learning") != "false" {
			t.Fatalf("header CLI v0.5.112 tidak sesuai")
		}
		if r.Header.Get("Accept") != "text/event-stream" {
			t.Fatalf("Accept header salah: %q", r.Header.Get("Accept"))
		}

		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("gagal decode body: %v", err)
		}
		capturedBody = body
		threadID, _ := body["threadId"].(string)
		if threadID == "" || r.Header.Get("x-session-id") != threadID {
			t.Fatalf("x-session-id (%q) harus sama dengan threadId (%q)", r.Header.Get("x-session-id"), threadID)
		}
		seenThreadIDs = append(seenThreadIDs, threadID)

		w.Header().Set("Content-Type", "application/x-ndjson")
		fmt.Fprintln(w, `{"type":"start"}`)
		fmt.Fprintln(w, `{"type":"reasoning-delta","id":"reasoning-0","text":"berpikir internal"}`)
		fmt.Fprintln(w, `{"type":"text-delta","id":"txt-0","text":"Halo "}`)
		fmt.Fprintln(w, `{"type":"text-delta","id":"txt-0","text":"bro"}`)
		fmt.Fprintln(w, `{"type":"tool-input-start","id":"call_1","toolName":"get_signals","dynamic":false}`)
		fmt.Fprintln(w, `{"type":"tool-input-delta","id":"call_1","delta":"{\"symbol\":"}`)
		fmt.Fprintln(w, `{"type":"tool-input-delta","id":"call_1","delta":"\"XAUUSD\"}"}`)
		fmt.Fprintln(w, `{"type":"tool-input-end","id":"call_1"}`)
		fmt.Fprintln(w, `{"type":"tool-call","toolCallId":"call_1","toolName":"get_signals","input":{"symbol":"XAUUSD"}}`)
		fmt.Fprintln(w, `{"type":"tool-call","toolCallId":"call_2","toolName":"get_watchlist","input":{"limit":5}}`)
		fmt.Fprintln(w, `{"type":"finish-step","finishReason":"tool-calls","usage":{"inputTokens":328,"cachedInputTokens":200,"outputTokens":82,"reasoningTokens":26,"outputTokenDetails":{"textTokens":56,"reasoningTokens":26},"totalTokens":410}}`)
		fmt.Fprintln(w, `{"type":"finish","finishReason":"tool-calls","totalUsage":{"inputTokens":328,"cachedInputTokens":200,"outputTokens":82,"reasoningTokens":26,"outputTokenDetails":{"textTokens":56,"reasoningTokens":26},"totalTokens":410}}`)
	}))
	defer srv.Close()

	client := NewClient(ClientConfig{
		Provider: "cmc",
		BaseURL:  srv.URL,
		APIKey:   "user_secret_key_123456",
		Timeout:  5 * time.Second,
	})

	temp := 0.3
	req := ChatRequest{
		Model:       "cmc/deepseek/deepseek-v4.1-flash",
		SessionID:   "sess-ila-42",
		MaxTokens:   1024,
		Temperature: &temp,
		Tools: []ToolDefinition{
			{
				Type: "function",
				Function: ToolFunctionSchema{
					Name:        "get_signals",
					Description: "Ambil sinyal",
					Parameters:  json.RawMessage(`{"type":"object","properties":{"symbol":{"type":"string"}}}`),
				},
			},
		},
		Messages: []ChatMessage{
			{Role: "system", Content: "Aturan ILA 2.0"},
			{
				Role:    "user",
				Content: "Analisa chart ini",
				Images: []ImagePart{
					{DataURI: "data:image/png;base64,AAAA"},
				},
			},
			{
				Role:    "assistant",
				Content: "Sebentar dicek",
				ToolCalls: []ToolCall{
					{ID: "prev_1", Type: "function", Function: ToolCallFunction{Name: "get_signals", Arguments: `{"symbol":"EURUSD"}`}},
				},
			},
			{
				Role:       "tool",
				ToolCallID: "prev_1",
				Content:    `{"ok":true}`,
			},
		},
	}

	var streamed strings.Builder
	res, err := client.Stream(context.Background(), req, func(delta string) error {
		streamed.WriteString(delta)
		return nil
	})
	if err != nil {
		t.Fatalf("Stream error: %v", err)
	}
	if streamed.String() != "Halo bro" || res.Content != "Halo bro" {
		t.Fatalf("konten salah (reasoning tidak boleh bocor): %q / %q", streamed.String(), res.Content)
	}
	if len(res.ToolCalls) != 2 {
		t.Fatalf("diharapkan 2 tool calls, dapat %d: %+v", len(res.ToolCalls), res.ToolCalls)
	}
	if res.ToolCalls[0].ID != "call_1" || res.ToolCalls[0].Function.Name != "get_signals" || res.ToolCalls[0].Function.Arguments != `{"symbol":"XAUUSD"}` {
		t.Fatalf("tool call 0 salah: %+v", res.ToolCalls[0])
	}
	if res.ToolCalls[1].ID != "call_2" || res.ToolCalls[1].Function.Name != "get_watchlist" || res.ToolCalls[1].Function.Arguments != `{"limit":5}` {
		t.Fatalf("tool call fallback 1 salah: %+v", res.ToolCalls[1])
	}
	if res.FinishReason != "tool_calls" {
		t.Fatalf("finish reason salah: %q", res.FinishReason)
	}
	if res.Usage.InputTokens != 328 || res.Usage.CachedInputTokens != 200 || res.Usage.ReasoningTokens != 26 || res.Usage.TextTokens != 56 {
		t.Fatalf("usage tidak terurai dengan benar: %+v", res.Usage)
	}

	// Verifikasi struktur params payload
	params := capturedBody["params"].(map[string]any)
	if params["model"] != "deepseek/deepseek-v4.1-flash" {
		t.Fatalf("prefix cmc/ seharusnya dibersihkan, dapat: %#v", params["model"])
	}
	if params["system"] != "Aturan ILA 2.0" {
		t.Fatalf("params.system salah: %#v", params["system"])
	}
	if params["stream"] != true {
		t.Fatalf("params.stream harus true")
	}
	if params["max_tokens"] != float64(1024+commandCodeVisionHeadroom) {
		t.Fatalf("params.max_tokens vision harus menyertakan headroom vision, dapat: %#v", params["max_tokens"])
	}
	msgs := params["messages"].([]any)
	if len(msgs) != 3 {
		t.Fatalf("system harus diekstrak dari messages; diharapkan 3 pesan, dapat %d", len(msgs))
	}
	userContent := msgs[0].(map[string]any)["content"].([]any)
	if len(userContent) != 2 {
		t.Fatalf("pesan user harus punya 2 block (text + image), dapat %d", len(userContent))
	}
	imgBlock := userContent[1].(map[string]any)
	if imgBlock["type"] != "image" || imgBlock["mimeType"] != "image/png" || imgBlock["mediaType"] != "image/png" {
		t.Fatalf("block image salah: %#v", imgBlock)
	}
	toolBlock := msgs[2].(map[string]any)["content"].([]any)[0].(map[string]any)
	if toolBlock["type"] != "tool-result" || toolBlock["toolName"] != "get_signals" {
		t.Fatalf("tool-result fallback toolName gagal: %#v", toolBlock)
	}

	// Panggilan kedua dengan SessionID sama harus menghasilkan threadId deterministik identik.
	if _, err := client.Complete(context.Background(), req); err != nil {
		t.Fatalf("Complete error: %v", err)
	}
	if len(seenThreadIDs) != 2 || seenThreadIDs[0] != seenThreadIDs[1] {
		t.Fatalf("threadId tidak deterministik: %v", seenThreadIDs)
	}
}

func TestCommandCodeClient_InitialStreamErrorRetryAndStatusMapping(t *testing.T) {
	var attempts atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := attempts.Add(1)
		w.WriteHeader(http.StatusOK)
		if n <= 2 {
			// HTTP 200 dengan event error upstream sementara -> dipetakan 503 dan di-retry
			fmt.Fprintln(w, `{"type":"error","errorText":"upstream temporarily unavailable"}`)
			return
		}
		fmt.Fprintln(w, `{"type":"text-delta","delta":"sukses setelah retry"}`)
		fmt.Fprintln(w, `{"type":"finish","finishReason":"stop"}`)
	}))
	defer srv.Close()

	cc := NewCommandCodeClient(ClientConfig{
		BaseURL: srv.URL,
		APIKey:  "user_retry_test",
		Timeout: 5 * time.Second,
	}).(*commandCodeClient)
	cc.retryDelays = []time.Duration{time.Millisecond, time.Millisecond}

	res, err := cc.Complete(context.Background(), ChatRequest{
		Model:    "claude-sonnet-4",
		Messages: []ChatMessage{{Role: "user", Content: "ping"}},
	})
	if err != nil {
		t.Fatalf("seharusnya sukses pada percobaan ke-3, dapat error: %v", err)
	}
	if res.Content != "sukses setelah retry" {
		t.Fatalf("konten salah: %q", res.Content)
	}
	if attempts.Load() != 3 {
		t.Fatalf("diharapkan 3 percobaan, dapat %d", attempts.Load())
	}
}

func TestCommandCodeClient_NonRetryableAuthErrorAndMidStreamError(t *testing.T) {
	t.Run("401 dari error awal tidak di-retry", func(t *testing.T) {
		var attempts atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			attempts.Add(1)
			w.WriteHeader(http.StatusOK)
			fmt.Fprintln(w, `{"type":"error","errorText":"Unauthorized: invalid API key"}`)
		}))
		defer srv.Close()

		cc := NewCommandCodeClient(ClientConfig{BaseURL: srv.URL, APIKey: "user_bad"}).(*commandCodeClient)
		cc.retryDelays = []time.Duration{time.Millisecond, time.Millisecond}

		_, err := cc.Complete(context.Background(), ChatRequest{
			Model:    "claude-sonnet-4",
			Messages: []ChatMessage{{Role: "user", Content: "halo"}},
		})
		if err == nil || !strings.Contains(err.Error(), "401") {
			t.Fatalf("diharapkan error status 401, dapat: %v", err)
		}
		if attempts.Load() != 1 {
			t.Fatalf("error 401 tidak boleh di-retry, percobaan=%d", attempts.Load())
		}
	})

	t.Run("error di tengah stream tidak di-retry", func(t *testing.T) {
		var attempts atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			attempts.Add(1)
			w.WriteHeader(http.StatusOK)
			fmt.Fprintln(w, `{"type":"text-delta","delta":"sebagian"}`)
			fmt.Fprintln(w, `{"type":"error","errorText":"upstream temporarily unavailable"}`)
		}))
		defer srv.Close()

		cc := NewCommandCodeClient(ClientConfig{BaseURL: srv.URL, APIKey: "user_mid"}).(*commandCodeClient)
		cc.retryDelays = []time.Duration{time.Millisecond, time.Millisecond}

		var got strings.Builder
		_, err := cc.Stream(context.Background(), ChatRequest{
			Model:    "claude-sonnet-4",
			Messages: []ChatMessage{{Role: "user", Content: "halo"}},
		}, func(delta string) error {
			got.WriteString(delta)
			return nil
		})
		if err == nil || !strings.Contains(err.Error(), "commandcode stream error") {
			t.Fatalf("diharapkan stream error, dapat: %v", err)
		}
		if got.String() != "sebagian" {
			t.Fatalf("delta awal harusnya sudah terkirim, dapat: %q", got.String())
		}
		if attempts.Load() != 1 {
			t.Fatalf("error di tengah stream tidak boleh di-retry, percobaan=%d", attempts.Load())
		}
	})
}

func TestCommandCodeClient_CustomVersionOverride(t *testing.T) {
	var gotVersion string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotVersion = r.Header.Get("x-command-code-version")
		w.WriteHeader(http.StatusOK)
		fmt.Fprintln(w, `{"type":"text-delta","text":"ok"}`)
	}))
	defer srv.Close()

	cc := NewCommandCodeClient(ClientConfig{
		BaseURL:            srv.URL,
		APIKey:             "user_ver",
		CommandCodeVersion: "2.0.0",
	})
	if _, err := cc.Complete(context.Background(), ChatRequest{
		Model:    "deepseek/deepseek-v4.1-flash",
		Messages: []ChatMessage{{Role: "user", Content: "ping"}},
	}); err != nil {
		t.Fatalf("complete gagal: %v", err)
	}
	if gotVersion != "2.0.0" {
		t.Fatalf("x-command-code-version = %q, ingin 2.0.0", gotVersion)
	}
}

func TestCommandCodeClient_StripsLeakedDSMLAndThinkingFromStream(t *testing.T) {
	t.Run("think block stripped inline without marking DSMLLeaked", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			fmt.Fprintln(w, `{"type":"text-delta","delta":"<think>cek dulu"}`)
			fmt.Fprintln(w, `{"type":"text-delta","delta":"</think>Halo XAUUSD valid."}`)
			fmt.Fprintln(w, `{"type":"finish","finishReason":"stop"}`)
		}))
		defer srv.Close()

		cc := NewCommandCodeClient(ClientConfig{BaseURL: srv.URL, APIKey: "user_think"})
		var streamed strings.Builder
		res, err := cc.Stream(context.Background(), ChatRequest{
			Model:    "deepseek/deepseek-v4.1-flash",
			Messages: []ChatMessage{{Role: "user", Content: "cek xau"}},
		}, func(delta string) error {
			streamed.WriteString(delta)
			return nil
		})
		if err != nil {
			t.Fatalf("Stream error: %v", err)
		}
		if !res.MarkupLeaked || res.DSMLLeaked {
			t.Fatalf("expected MarkupLeaked=true & DSMLLeaked=false, got markup=%v dsml=%v", res.MarkupLeaked, res.DSMLLeaked)
		}
		if res.Content != "Halo XAUUSD valid." || streamed.String() != "Halo XAUUSD valid." {
			t.Fatalf("content=%q streamed=%q want %q", res.Content, streamed.String(), "Halo XAUUSD valid.")
		}
	})

	t.Run("DSML markup swallows remainder until EOF and sets DSMLLeaked", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			fmt.Fprintln(w, `{"type":"text-delta","delta":"<｜DSML｜ calls> <｜DSML｜ invoke<｜DSML｜ invoke name=\"get_channel_signals\">"}`)
			fmt.Fprintln(w, `{"type":"text-delta","delta":" <｜DSML｜ parameter<｜DSML｜ parameter name=\"date_wib\" string=\"true\">2026</｜DSML｜ parameter>"}`)
			fmt.Fprintln(w, `{"type":"text-delta","delta":" <｜DSML｜ parameter name=\"limit\" string=\"false\">15</｜DSML｜ parameter></｜DSML｜ invoke></｜DSML｜ calls>"}`)
			fmt.Fprintln(w, `{"type":"finish","finishReason":"stop"}`)
		}))
		defer srv.Close()

		cc := NewCommandCodeClient(ClientConfig{BaseURL: srv.URL, APIKey: "user_dsml"})
		var streamed strings.Builder
		res, err := cc.Stream(context.Background(), ChatRequest{
			Model:    "deepseek/deepseek-v4.1-flash",
			Messages: []ChatMessage{{Role: "user", Content: "cek sinyal"}},
		}, func(delta string) error {
			streamed.WriteString(delta)
			return nil
		})
		if err != nil {
			t.Fatalf("Stream error: %v", err)
		}
		if !res.MarkupLeaked || !res.DSMLLeaked {
			t.Fatalf("expected MarkupLeaked=true & DSMLLeaked=true, got markup=%v dsml=%v", res.MarkupLeaked, res.DSMLLeaked)
		}
		if res.Content != "" || streamed.String() != "" {
			t.Fatalf("tidak boleh ada potongan parameter DSML yang lolos, content=%q streamed=%q", res.Content, streamed.String())
		}
	})
}
