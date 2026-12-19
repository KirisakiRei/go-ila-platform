package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// TestDSMLScenarios_001To060 menjalankan 60 skenario uji (S001-S060) pada layer
// markup guard, streaming filter, CommandCode NDJSON, OpenAI SSE, tool flattening,
// compactor, dan error classifier — termasuk replay persis sampel log 18-19 Des.
func TestDSMLScenarios_001To060(t *testing.T) {
	// =========================================================================
	// KELOMPOK A (S001-S015): Replay & Mutasi Insiden Log Produksi 19 Des
	// =========================================================================
	prodC5 := `<｜DSML｜ calls> <｜DSML｜ invoke<｜DSML｜ invoke name="get_channel_signals"> ` +
		`<｜DSML｜ parameter<｜DSML｜ parameter name="date_wib" string="true">2026</｜DSML｜ parameter> ` +
		`<｜DSML｜ parameter name="limit" string="false">15</｜DSML｜ parameter> </｜DSML｜ invoke> </｜DSML｜ calls>`
	prod71 := `<｜DSML｜ calls> <｜DSML｜ invoke name="<｜DSML｜ invoke name="get_channel_signals"> ` +
		`<｜DSML｜ parameter name="date_wib" string="true">2026-12-</｜DSML｜ parameter> ` +
		`<｜DSML｜ parameter name="limit">15`

	runStreamRunes := func(raw string, step int) (string, bool, bool, string) {
		var out strings.Builder
		f := newStreamMarkupFilter(func(s string) error {
			out.WriteString(s)
			return nil
		})
		runes := []rune(raw)
		for i := 0; i < len(runes); i += step {
			end := i + step
			if end > len(runes) {
				end = len(runes)
			}
			if err := f.Write(string(runes[i:end])); err != nil {
				t.Fatalf("Write error: %v", err)
			}
		}
		if err := f.Flush(); err != nil {
			t.Fatalf("Flush error: %v", err)
		}
		return out.String(), f.Leaked(), f.DSMLLeaked(), f.LeakedSample()
	}

	t.Run("S001_prod_c5ca6971_sanitize_and_stream", func(t *testing.T) {
		cleaned, leaked, sample := SanitizeModelText(prodC5)
		if !leaked || !ContainsDSMLMarkup(prodC5) || cleaned != "" || sample == "" {
			t.Fatalf("sanitize gagal: cleaned=%q leaked=%v sample=%q", cleaned, leaked, sample)
		}
		out, sl, dsml, _ := runStreamRunes(prodC5, 1)
		if !sl || !dsml || out != "" {
			t.Fatalf("stream gagal: out=%q leaked=%v dsml=%v", out, sl, dsml)
		}
	})

	t.Run("S002_prod_714d7bf9_sanitize_and_stream", func(t *testing.T) {
		cleaned, leaked, _ := SanitizeModelText(prod71)
		if !leaked || !ContainsDSMLMarkup(prod71) || cleaned != "" {
			t.Fatalf("sanitize gagal: cleaned=%q leaked=%v", cleaned, leaked)
		}
		out, sl, dsml, _ := runStreamRunes(prod71, 2)
		if !sl || !dsml || out != "" {
			t.Fatalf("stream gagal: out=%q leaked=%v dsml=%v", out, sl, dsml)
		}
	})

	t.Run("S003_prod_c5ca6971_commandcode_ndjson_e2e", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			for _, r := range []rune(prodC5) {
				b, _ := json.Marshal(map[string]string{"type": "text-delta", "delta": string(r)})
				fmt.Fprintln(w, string(b))
			}
			fmt.Fprintln(w, `{"type":"finish","finishReason":"stop"}`)
		}))
		defer srv.Close()
		cc := NewCommandCodeClient(ClientConfig{BaseURL: srv.URL, APIKey: "k"})
		var got strings.Builder
		res, err := cc.Stream(context.Background(), ChatRequest{Model: "deepseek/deepseek-v4.1-flash", Messages: []ChatMessage{{Role: "user", Content: "tes"}}}, func(d string) error {
			got.WriteString(d)
			return nil
		})
		if err != nil {
			t.Fatalf("err=%v", err)
		}
		if !res.DSMLLeaked || !res.MarkupLeaked || res.Content != "" || got.String() != "" {
			t.Fatalf("kebocoran lolos: content=%q streamed=%q dsml=%v", res.Content, got.String(), res.DSMLLeaked)
		}
	})

	t.Run("S004_prod_714d7bf9_commandcode_ndjson_e2e", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			chunks := []string{
				`<｜DSML｜ calls> <｜DSML｜ invoke name="`,
				`<｜DSML｜ invoke name="get_channel_signals"> `,
				`<｜DSML｜ parameter name="date_wib" string="true">2026-12-</｜DSML｜ parameter> `,
				`<｜DSML｜ parameter name="limit">15`,
			}
			for _, ch := range chunks {
				b, _ := json.Marshal(map[string]string{"type": "text-delta", "delta": ch})
				fmt.Fprintln(w, string(b))
			}
			fmt.Fprintln(w, `{"type":"finish","finishReason":"stop"}`)
		}))
		defer srv.Close()
		cc := NewCommandCodeClient(ClientConfig{BaseURL: srv.URL, APIKey: "k"})
		res, err := cc.Complete(context.Background(), ChatRequest{Model: "deepseek/deepseek-v4.1-flash", Messages: []ChatMessage{{Role: "user", Content: "tes"}}})
		if err != nil {
			t.Fatalf("err=%v", err)
		}
		if !res.DSMLLeaked || res.Content != "" {
			t.Fatalf("diharapkan DSMLLeaked=true & Content='', dapat dsml=%v content=%q", res.DSMLLeaked, res.Content)
		}
	})

	dsmlVariants := []struct {
		id  string
		raw string
	}{
		{"S005_malformed_nested_invoke_only", `<｜DSML｜ invoke<｜DSML｜ invoke name="get_channel_signals"><｜DSML｜ parameter name="d">2026`},
		{"S006_malformed_nested_parameter_only", `<｜DSML｜ parameter<｜DSML｜ parameter name="limit">15</｜DSML｜ parameter>`},
		{"S007_multi_space_and_tabs_around_dsml", "< \t｜ DSML ｜   calls >2026-12-13</ ｜ DSML ｜ calls >"},
		{"S008_mixed_case_dsml", `<｜dSmL｜ Calls><｜DsMl｜ Parameter name="x">999</｜DsMl｜ Parameter>`},
		{"S009_fullwidth_angle_brackets_dsml", `＜｜DSML｜ calls＞＜｜DSML｜ parameter＞XAUUSD＜/｜DSML｜ parameter＞`},
		{"S010_ascii_pipe_spaced_dsml", `<| DSML | calls><| DSML | invoke name="x"><| DSML | parameter>15</| DSML | parameter>`},
		{"S011_bare_fullwidth_dsml_without_lt", `｜DSML｜ calls> 2026-12-15`},
		{"S012_orphan_closing_dsml_tags", `</｜DSML｜ calls> </|DSML|invoke>`},
	}
	for _, tc := range dsmlVariants {
		t.Run(tc.id, func(t *testing.T) {
			cleaned, leaked, _ := SanitizeModelText(tc.raw)
			if !leaked || !ContainsDSMLMarkup(tc.raw) || cleaned != "" {
				t.Fatalf("sanitize gagal: cleaned=%q leaked=%v", cleaned, leaked)
			}
			out, sl, dsml, _ := runStreamRunes(tc.raw, 1)
			if !sl || !dsml || out != "" {
				t.Fatalf("stream gagal: out=%q leaked=%v dsml=%v", out, sl, dsml)
			}
		})
	}

	t.Run("S013_utf8_byte_split_inside_fullwidth_pipe", func(t *testing.T) {
		raw := `<｜DSML｜ calls>2026-12-18`
		var out strings.Builder
		f := newStreamMarkupFilter(func(s string) error {
			out.WriteString(s)
			return nil
		})
		for i := 0; i < len(raw); i++ {
			if err := f.Write(raw[i : i+1]); err != nil {
				t.Fatalf("Write byte %d error: %v", i, err)
			}
		}
		if err := f.Flush(); err != nil {
			t.Fatalf("Flush error: %v", err)
		}
		if !f.DSMLLeaked() || out.String() != "" {
			t.Fatalf("byte-level UTF-8 split bocor: dsml=%v out=%q", f.DSMLLeaked(), out.String())
		}
	})

	t.Run("S014_dsml_after_short_prolog_swallows_all_params", func(t *testing.T) {
		raw := `Sebentar bro saya cek ya <｜DSML｜ calls><｜DSML｜ parameter>2026</｜DSML｜ parameter>`
		out, sl, dsml, _ := runStreamRunes(raw, 2)
		if !sl || !dsml {
			t.Fatalf("expected leaked & dsml")
		}
		if strings.Contains(out, "2026") || strings.Contains(out, "DSML") {
			t.Fatalf("parameter bocor setelah prolog: %q", out)
		}
	})

	t.Run("S015_think_then_dsml_marks_dsml_and_blocks_params", func(t *testing.T) {
		raw := `<think>mikir panjang</think><｜DSML｜ calls><｜DSML｜ parameter>15</｜DSML｜ parameter>`
		out, sl, dsml, _ := runStreamRunes(raw, 2)
		if !sl || !dsml || out != "" {
			t.Fatalf("expected empty out & dsml=true, got out=%q leaked=%v dsml=%v", out, sl, dsml)
		}
	})

	// =========================================================================
	// KELOMPOK B (S016-S030): DeepSeek Special Tokens, Thinking, & OpenAI SSE
	// =========================================================================
	specialDSML := []struct {
		id  string
		raw string
	}{
		{"S016_deepseek_tool_calls_begin_end", `<｜tool▁calls▁begin｜>{"name":"get_signals"}<｜tool▁calls▁end｜>`},
		{"S017_deepseek_unclosed_tool_calls_begin", `<｜tool▁calls▁begin｜>{"name":"fetch_chart_candles","symbol":"XAUUSD"`},
		{"S018_ascii_tool_calls_begin_end", `<|tool_calls_begin|>{"a":1}<|tool_calls_end|>`},
		{"S019_deepseek_tool_call_sep_token", `<｜tool▁call▁begin｜>function<｜tool▁sep｜>get_signals`},
		{"S020_deepseek_bos_eos_tokens", `<｜begin▁of▁sentence｜>halo<｜end▁of▁sentence｜>`},
	}
	for _, tc := range specialDSML {
		t.Run(tc.id, func(t *testing.T) {
			if !ContainsDSMLMarkup(tc.raw) {
				t.Fatalf("ContainsDSMLMarkup harus true untuk %q", tc.raw)
			}
			out, sl, dsml, _ := runStreamRunes(tc.raw, 2)
			if !sl || !dsml || strings.Contains(out, "tool") || strings.Contains(out, "sentence") {
				t.Fatalf("token khusus bocor: out=%q leaked=%v dsml=%v", out, sl, dsml)
			}
		})
	}

	thinkCases := []struct {
		id   string
		raw  string
		want string
	}{
		{"S021_think_closed_preserves_answer", `<think>cek C2 dulu</think>XAUUSD valid C2.`, `XAUUSD valid C2.`},
		{"S022_thought_closed_preserves_answer", `<thought>analisa internal</thought>Setup belum konfirmasi.`, `Setup belum konfirmasi.`},
		{"S023_reasoning_closed_preserves_answer", `<reasoning>step 1..2</reasoning>Tunggu close H4.`, `Tunggu close H4.`},
		{"S024_think_with_attributes", `<think mode="v4">internal</think>Lanjut.`, `Lanjut.`},
		{"S025_unclosed_think_length_cutoff", `<think>reasoning terpotong karena max_tokens`, ``},
		{"S026_stray_closing_think_tag", `</think>Jawaban langsung.`, `Jawaban langsung.`},
		{"S027_multiple_think_blocks", `<think>a</think>Halo <think>b</think>bro.`, `Halo bro.`},
	}
	for _, tc := range thinkCases {
		t.Run(tc.id, func(t *testing.T) {
			if ContainsDSMLMarkup(tc.raw) {
				t.Fatalf("blok thinking tidak boleh ditandai ContainsDSMLMarkup")
			}
			out, sl, dsml, _ := runStreamRunes(tc.raw, 2)
			if !sl || dsml || out != tc.want {
				t.Fatalf("think stream gagal: out=%q want=%q leaked=%v dsml=%v", out, tc.want, sl, dsml)
			}
		})
	}

	t.Run("S028_openai_sse_stream_swallows_spaced_dsml", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprintln(w, `data: {"choices":[{"delta":{"content":"<｜DSML｜ calls><｜DSML｜ parameter>2026</｜DSML｜ parameter>"},"finish_reason":""}]}`)
			fmt.Fprintln(w, `data: {"choices":[{"delta":{},"finish_reason":"stop"}]}`)
			fmt.Fprintln(w, `data: [DONE]`)
		}))
		defer srv.Close()
		oc := NewOpenAIClient(ClientConfig{BaseURL: srv.URL, APIKey: "k"})
		var streamed strings.Builder
		res, err := oc.Stream(context.Background(), ChatRequest{Model: "deepseek-v4", Messages: []ChatMessage{{Role: "user", Content: "hi"}}}, func(d string) error {
			streamed.WriteString(d)
			return nil
		})
		if err != nil {
			t.Fatalf("err=%v", err)
		}
		if !res.DSMLLeaked || res.Content != "" || streamed.String() != "" {
			t.Fatalf("SSE bocor: dsml=%v content=%q streamed=%q", res.DSMLLeaked, res.Content, streamed.String())
		}
	})

	t.Run("S029_openai_complete_nonstream_dsml", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprintln(w, `{"choices":[{"message":{"content":"<｜DSML｜ invoke name=\"x\">2026</｜DSML｜ invoke>"},"finish_reason":"stop"}]}`)
		}))
		defer srv.Close()
		oc := NewOpenAIClient(ClientConfig{BaseURL: srv.URL, APIKey: "k"})
		res, err := oc.Complete(context.Background(), ChatRequest{Model: "deepseek-v4", Messages: []ChatMessage{{Role: "user", Content: "hi"}}})
		if err != nil {
			t.Fatalf("err=%v", err)
		}
		if !res.DSMLLeaked || !res.MarkupLeaked || res.Content != "" {
			t.Fatalf("Complete gagal: dsml=%v markup=%v content=%q", res.DSMLLeaked, res.MarkupLeaked, res.Content)
		}
	})

	t.Run("S030_commandcode_healthy_reasoning_plus_tool_call", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			fmt.Fprintln(w, `{"type":"reasoning-delta","delta":"cek sinyal terbaru"}`)
			fmt.Fprintln(w, `{"type":"tool-input-start","toolCallId":"tc_1","toolName":"get_channel_signals"}`)
			fmt.Fprintln(w, `{"type":"tool-input-delta","toolCallId":"tc_1","inputTextDelta":"{\"limit\":15}"}`)
			fmt.Fprintln(w, `{"type":"tool-call","toolCallId":"tc_1","toolName":"get_channel_signals","input":{"limit":15}}`)
			fmt.Fprintln(w, `{"type":"finish","finishReason":"tool-calls"}`)
		}))
		defer srv.Close()
		cc := NewCommandCodeClient(ClientConfig{BaseURL: srv.URL, APIKey: "k"})
		res, err := cc.Complete(context.Background(), ChatRequest{Model: "deepseek/deepseek-v4.1-flash", Messages: []ChatMessage{{Role: "user", Content: "sinyal"}}})
		if err != nil {
			t.Fatalf("err=%v", err)
		}
		if res.DSMLLeaked || res.MarkupLeaked || len(res.ToolCalls) != 1 || res.FinishReason != "tool_calls" {
			t.Fatalf("tool call sehat salah deteksi: %+v", res)
		}
	})

	// =========================================================================
	// KELOMPOK C (S031-S045): Anti-False-Positive Trading & Bahasa Natural
	// =========================================================================
	normalTexts := []struct {
		id   string
		text string
	}{
		{"S031_trading_price_comparisons", "Close < 3650.50 dan RR > 2.0, SL < 3620, TP >= 3710."},
		{"S032_discord_mentions_and_channels", "Halo <@1580591287575515299> <@&999> cek <#1580958989871616080> ya!"},
		{"S033_markdown_table_many_pipes", "| Pair | Entry | SL | TP | RR |\n|---|---|---|---|---|\n| XAUUSD | 3650 | 3630 | 3710 | 3.0 |\n| BTCUSDT | 95000 | 94000 | 98000 | 3.0 |"},
		{"S034_discussing_word_dsml_with_pipes", "Bug DSML sudah beres | status | OK | catatan < 5 menit."},
		{"S035_tight_angle_operators", "Cek a<b, c<=d, e<>f, <3 mantap bro!"},
		{"S036_benign_html_tags", "<code>XAUUSD</code> <br> <b>TP</b> <i>H4->M15</i>"},
		{"S037_spaced_lt_numbers", "Harga < 100 dan < 200 lalu < 300."},
		{"S038_ascii_arrows_and_pipes", "<-- swing low | --> swing high | <=== FTM | ===> CISD"},
		{"S039_fullwidth_pipe_non_dsml", "XAUUSD｜H4｜M15 valid bro"},
		{"S040_fullwidth_lt_non_dsml", "＜CATATAN＞ XAUUSD aman, ＜INFO＞ tunggu close"},
		{"S041_json_codeblock_with_lt", "```json\n{\"expr\": \"close < low\", \"tool_calls\": 0}\n```"},
		{"S042_very_long_text_8000_chars", strings.Repeat("XAUUSD close < 3650 | RR > 2.5 | ", 250)},
		{"S043_empty_and_whitespace", "   \n\t  "},
		{"S044_multicurrency_multiline", "EUR/USD < 1.0850\nGBP/USD > 1.2700\nRisk <= 1% | Max 2 posisi"},
		{"S045_chunk_boundary_right_after_lt", "< 3650.25 valid"},
	}
	for _, tc := range normalTexts {
		t.Run(tc.id, func(t *testing.T) {
			if ContainsDSMLMarkup(tc.text) || ContainsLeakedMarkup(tc.text) {
				t.Fatalf("false positive deteksi pada teks normal: %q", tc.text)
			}
			cleaned, leaked, _ := SanitizeModelText(tc.text)
			if leaked || cleaned != tc.text {
				t.Fatalf("SanitizeModelText mengubah teks normal: leaked=%v cleaned=%q", leaked, cleaned)
			}
			out, sl, dsml, _ := runStreamRunes(tc.text, 1)
			if sl || dsml || out != tc.text {
				t.Fatalf("streamMarkupFilter merusak teks normal: leaked=%v dsml=%v out=%q want=%q", sl, dsml, out, tc.text)
			}
		})
	}

	// =========================================================================
	// KELOMPOK D (S046-S060): Flattening, Compactor, & Error Classifiers
	// =========================================================================
	t.Run("S046_flatten_single_tool_round", func(t *testing.T) {
		msgs := []ChatMessage{
			{Role: "system", Content: "sys"},
			{Role: "user", Content: "cek sinyal"},
			{Role: "assistant", ToolCalls: []ToolCall{{ID: "1", Type: "function", Function: ToolCallFunction{Name: "get_channel_signals", Arguments: `{"limit":15}`}}}},
			{Role: "tool", ToolCallID: "1", Name: "get_channel_signals", Content: `{"ok":true,"today_calls":2}`},
		}
		flat := FlattenToolContextForFinalRound(msgs, "Jawab ringkas.")
		if len(flat) != 2 || flat[1].Role != "user" || !strings.Contains(flat[1].Content, "today_calls") {
			t.Fatalf("flatten salah: %+v", flat)
		}
	})

	t.Run("S047_flatten_two_rounds_three_tools_prod_c5", func(t *testing.T) {
		msgs := []ChatMessage{
			{Role: "system", Content: "sys"},
			{Role: "user", Content: "rekap minggu ini"},
			{Role: "assistant", ToolCalls: []ToolCall{{ID: "1", Type: "function", Function: ToolCallFunction{Name: "get_channel_signals", Arguments: `{"limit":15}`}}}},
			{Role: "tool", ToolCallID: "1", Name: "get_channel_signals", Content: `{"ok":true,"d":"latest"}`},
			{Role: "assistant", ToolCalls: []ToolCall{
				{ID: "2", Type: "function", Function: ToolCallFunction{Name: "get_channel_signals", Arguments: `{"date_wib":"2026-12-15"}`}},
				{ID: "3", Type: "function", Function: ToolCallFunction{Name: "get_channel_signals", Arguments: `{"date_wib":"2026-12-14"}`}},
			}},
			{Role: "tool", ToolCallID: "2", Name: "get_channel_signals", Content: `{"ok":true,"d":"15"}`},
			{Role: "tool", ToolCallID: "3", Name: "get_channel_signals", Content: `{"ok":true,"d":"14"}`},
		}
		flat := FlattenToolContextForFinalRound(msgs, "Final.")
		if len(flat) != 2 {
			t.Fatalf("harus 2 pesan (system+user), dapat %d", len(flat))
		}
		for _, want := range []string{`1. get_channel_signals({"limit":15})`, `2. get_channel_signals({"date_wib":"2026-12-15"})`, `3. get_channel_signals({"date_wib":"2026-12-14"})`} {
			if !strings.Contains(flat[1].Content, want) {
				t.Fatalf("kurang %q pada:\n%s", want, flat[1].Content)
			}
		}
	})

	t.Run("S048_flatten_strips_old_turn_tools_from_db_history", func(t *testing.T) {
		msgs := []ChatMessage{
			{Role: "system", Content: "sys"},
			{Role: "user", Content: "lama"},
			{Role: "assistant", ToolCalls: []ToolCall{{ID: "old", Type: "function", Function: ToolCallFunction{Name: "old_tool", Arguments: "{}"}}}},
			{Role: "tool", ToolCallID: "old", Name: "old_tool", Content: `{"secret_old":true}`},
			{Role: "assistant", Content: "jawaban lama"},
			{Role: "user", Content: "baru"},
			{Role: "assistant", ToolCalls: []ToolCall{{ID: "new", Type: "function", Function: ToolCallFunction{Name: "new_tool", Arguments: "{}"}}}},
			{Role: "tool", ToolCallID: "new", Name: "new_tool", Content: `{"fresh":true}`},
		}
		flat := FlattenToolContextForFinalRound(msgs, "Stop.")
		for _, m := range flat {
			if m.Role == "tool" || len(m.ToolCalls) > 0 {
				t.Fatalf("masih ada tool/ToolCalls: %+v", m)
			}
		}
		last := flat[len(flat)-1]
		if strings.Contains(last.Content, "secret_old") || !strings.Contains(last.Content, "fresh") {
			t.Fatalf("flatten mencampur data turn lama: %q", last.Content)
		}
	})

	t.Run("S049_flatten_preserves_vision_images", func(t *testing.T) {
		msgs := []ChatMessage{
			{Role: "user", Content: "bedah chart", Images: []ImagePart{{DataURI: "data:image/jpeg;base64,XYZ", MimeType: "image/jpeg"}}},
			{Role: "assistant", ToolCalls: []ToolCall{{ID: "1", Type: "function", Function: ToolCallFunction{Name: "fetch_chart_candles", Arguments: `{"symbol":"XAUUSD"}`}}}},
			{Role: "tool", ToolCallID: "1", Name: "fetch_chart_candles", Content: `{"candles":[]}`},
		}
		flat := FlattenToolContextForFinalRound(msgs, "Final.")
		if len(flat) != 1 || len(flat[0].Images) != 1 || flat[0].Images[0].DataURI != "data:image/jpeg;base64,XYZ" {
			t.Fatalf("gambar hilang saat flatten: %+v", flat)
		}
	})

	t.Run("S050_flatten_empty_user_text_with_image", func(t *testing.T) {
		msgs := []ChatMessage{
			{Role: "user", Content: "", Images: []ImagePart{{DataURI: "data:image/png;base64,AAA"}}},
			{Role: "assistant", ToolCalls: []ToolCall{{ID: "1", Type: "function", Function: ToolCallFunction{Name: "t", Arguments: `{}`}}}},
			{Role: "tool", ToolCallID: "1", Name: "t", Content: `{"ok":1}`},
		}
		flat := FlattenToolContextForFinalRound(msgs, "Analisa.")
		if len(flat) != 1 || !strings.HasPrefix(flat[0].Content, "[DATA_TOOL_FINAL_SUDAH_LENGKAP]") || len(flat[0].Images) != 1 {
			t.Fatalf("flatten user kosong gagal: %+v", flat)
		}
	})

	t.Run("S051_flatten_without_any_user_message", func(t *testing.T) {
		msgs := []ChatMessage{{Role: "system", Content: "sys"}}
		flat := FlattenToolContextForFinalRound(msgs, "Jawab.")
		if len(flat) != 2 || flat[1].Role != "user" || !strings.Contains(flat[1].Content, "Jawab.") {
			t.Fatalf("flatten tanpa user gagal: %+v", flat)
		}
	})

	t.Run("S052_flatten_without_tools_only_appends_instruction", func(t *testing.T) {
		msgs := []ChatMessage{{Role: "user", Content: "halo"}}
		flat := FlattenToolContextForFinalRound(msgs, "Singkat.")
		if len(flat) != 1 || strings.Contains(flat[0].Content, "DATA_TOOL_FINAL") || !strings.Contains(flat[0].Content, "[INSTRUKSI_FINAL: Singkat.]") {
			t.Fatalf("flatten non-tool salah: %+v", flat)
		}
	})

	t.Run("S053_flatten_truncates_oversized_tool_output", func(t *testing.T) {
		big := strings.Repeat("A", 8000)
		msgs := []ChatMessage{
			{Role: "user", Content: "q"},
			{Role: "assistant", ToolCalls: []ToolCall{{ID: "1", Type: "function", Function: ToolCallFunction{Name: "t", Arguments: "{}"}}}},
			{Role: "tool", ToolCallID: "1", Name: "t", Content: big},
		}
		flat := FlattenToolContextForFinalRound(msgs, "Done.")
		if !strings.Contains(flat[0].Content, "...(terpotong)") || len([]rune(flat[0].Content)) > 7000 {
			t.Fatalf("output besar tidak terpotong rapi: len=%d", len([]rune(flat[0].Content)))
		}
	})

	t.Run("S054_flatten_does_not_mutate_original_slice", func(t *testing.T) {
		orig := []ChatMessage{
			{Role: "user", Content: "asli"},
			{Role: "assistant", Content: "prolog", ToolCalls: []ToolCall{{ID: "1", Type: "function", Function: ToolCallFunction{Name: "t", Arguments: "{}"}}}},
			{Role: "tool", ToolCallID: "1", Name: "t", Content: "ok"},
		}
		_ = FlattenToolContextForFinalRound(orig, "Stop.")
		if orig[0].Content != "asli" || len(orig[1].ToolCalls) != 1 || len(orig) != 3 {
			t.Fatalf("orig termutasi: %+v", orig)
		}
	})

	t.Run("S055_compactor_rejects_truncated_json_prod_eae6f68b", func(t *testing.T) {
		raw := `{"rolling_summary":"18 Des: User bertanya soal XAUUSD lalu terpotong...`
		_, ok := parseCompactionJSON(raw)
		if ok || !looksLikeTruncatedJSON(raw) {
			t.Fatalf("JSON terpotong seharusnya gagal parse & terdeteksi truncated: ok=%v truncated=%v", ok, looksLikeTruncatedJSON(raw))
		}
	})

	t.Run("S056_compactor_strips_think_and_codefence", func(t *testing.T) {
		raw := "<think>susun json</think>\n```json\n{\"rolling_summary\":\"Ringkas baru\",\"user_memory\":\"- Pair XAUUSD\"}\n```"
		sanitized, _, _ := SanitizeModelText(raw)
		out, ok := parseCompactionJSON(sanitized)
		if !ok || out.RollingSummary != "Ringkas baru" || out.UserMemory != "- Pair XAUUSD" {
			t.Fatalf("compactor gagal parse: out=%+v ok=%v", out, ok)
		}
	})

	t.Run("S057_compactor_rejects_dsml_output", func(t *testing.T) {
		raw := `<｜DSML｜ calls><｜DSML｜ invoke name="x">2026</｜DSML｜ invoke></｜DSML｜ calls>`
		sanitized, _, _ := SanitizeModelText(raw)
		_, ok := parseCompactionJSON(sanitized)
		if ok || sanitized != "" {
			t.Fatalf("DSML di compactor harus bersih total & gagal parse JSON: sanitized=%q ok=%v", sanitized, ok)
		}
	})

	t.Run("S058_error_classifier_timeouts", func(t *testing.T) {
		for _, e := range []error{
			context.DeadlineExceeded,
			errors.New("Client.Timeout exceeded while awaiting headers"),
			errors.New("write tcp 172.18.0.5:8080->172.18.0.7:46954: i/o timeout"),
			errors.New("upstream commandcode status 504: gateway timeout"),
			errors.New("request timed out"),
		} {
			if !IsTimeoutError(e) {
				t.Fatalf("harus timeout: %v", e)
			}
		}
	})

	t.Run("S059_error_classifier_rate_limits", func(t *testing.T) {
		for _, e := range []error{
			&commandCodeError{Status: 429, Message: "slow down"},
			errors.New("upstream LLM status 429"),
			errors.New("rate limit exceeded"),
			errors.New("too many requests"),
			errors.New("quota exceeded"),
		} {
			if !IsRateLimitError(e) {
				t.Fatalf("harus rate limit: %v", e)
			}
		}
	})

	t.Run("S060_error_classifier_auth_billing_and_transport", func(t *testing.T) {
		for _, e := range []error{
			&commandCodeError{Status: 401, Message: "unauthorized"},
			&commandCodeError{Status: 402, Message: "insufficient credit"},
			&commandCodeError{Status: 403, Message: "forbidden"},
			errors.New("invalid Bearer sk-xxx"),
		} {
			if !IsUpstreamAuthOrBillingError(e) {
				t.Fatalf("harus auth/billing: %v", e)
			}
		}
		for _, e := range []error{
			&commandCodeError{Status: 503, Message: "unavailable"},
			errors.New("commandcode stream error: boom"),
			errors.New("9router error: bad gateway"),
		} {
			if !IsUpstreamTransportError(e) {
				t.Fatalf("harus transport: %v", e)
			}
		}
	})
}
