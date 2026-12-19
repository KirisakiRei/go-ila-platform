package assistant

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestSanitizeModelText_StripsDSMLAndThinking(t *testing.T) {
	cases := []struct {
		name       string
		input      string
		wantClean  string
		wantLeaked bool
	}{
		{
			name:       "normal trading text with angle brackets",
			input:      "Jika close < 3650.50 dan RR > 2.0, tunggu konfirmasi <@123456>.",
			wantClean:  "Jika close < 3650.50 dan RR > 2.0, tunggu konfirmasi <@123456>.",
			wantLeaked: false,
		},
		{
			name: "fullwidth DSML function_calls block",
			input: "Saya cek dulu datanya.\n<｜DSML｜function_calls>\n<｜DSML｜invoke name=\"get_signals\">\n" +
				"<｜DSML｜parameter name=\"symbol\" string=\"true\">XAUUSD</｜DSML｜parameter>\n" +
				"</｜DSML｜invoke>\n</｜DSML｜function_calls>\nHasilnya belum ada C2 valid.",
			wantClean:  "Saya cek dulu datanya.\n\nHasilnya belum ada C2 valid.",
			wantLeaked: true,
		},
		{
			name:       "unclosed DSML block until EOF",
			input:      "<｜DSML｜function_calls><｜DSML｜invoke name=\"evaluate_ila2_setup\"><｜DSML｜parameter name=\"symbol\">XAUUSD",
			wantClean:  "",
			wantLeaked: true,
		},
		{
			name:       "ASCII pipe DSML block",
			input:      "Setup valid.<|DSML|invoke name=\"get_signals\"><|DSML|parameter name=\"limit\">5</|DSML|parameter></|DSML|invoke>",
			wantClean:  "Setup valid.",
			wantLeaked: true,
		},
		{
			name:       "think block closed and unclosed",
			input:      "<think>Periksa dulu apakah C2 closure di SIBI sudah terkonfirmasi...</think>\nC2 closure belum valid.",
			wantClean:  "C2 closure belum valid.",
			wantLeaked: true,
		},
		{
			name:       "unclosed think block",
			input:      "<think>masih mikir panjang banget sampai habis token",
			wantClean:  "",
			wantLeaked: true,
		},
		{
			name:       "deepseek special tool token block",
			input:      "Ringkasan: <｜tool▁calls▁begin｜>{\"name\":\"get_signals\"}<｜tool▁calls▁end｜>Aman.",
			wantClean:  "Ringkasan: Aman.",
			wantLeaked: true,
		},
		{
			name:       "malformed spaced DSML calls and nested invoke/parameter from prod",
			input:      `<｜DSML｜ calls> <｜DSML｜ invoke<｜DSML｜ invoke name="get_channel_signals"> <｜DSML｜ parameter<｜DSML｜ parameter name="date_wib" string="true">2026</｜DSML｜ parameter> <｜DSML｜ parameter name="limit" string="false">15</｜DSML｜ parameter> </｜DSML｜ invoke> </｜DSML｜ calls>`,
			wantClean:  "",
			wantLeaked: true,
		},
		{
			name:       "malformed unclosed DSML with duplicated invoke attr from prod",
			input:      `<｜DSML｜ calls> <｜DSML｜ invoke name="<｜DSML｜ invoke name="get_channel_signals"> <｜DSML｜ parameter name="date_wib" string="true">2026-12-</｜DSML｜ parameter> <｜DSML｜ parameter name="limit">15`,
			wantClean:  "",
			wantLeaked: true,
		},
		{
			name:       "spaced DSML inside pipes and fullwidth angle brackets",
			input:      `＜｜ DSML ｜ calls＞＜｜DSML｜ parameter name="x"＞999＜/｜DSML｜ parameter＞＜/｜ DSML ｜ calls＞`,
			wantClean:  "",
			wantLeaked: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, leaked, sample := SanitizeModelText(tc.input)
			if leaked != tc.wantLeaked {
				t.Fatalf("leaked=%v want %v (got=%q)", leaked, tc.wantLeaked, got)
			}
			if got != tc.wantClean {
				t.Fatalf("cleaned=%q want %q", got, tc.wantClean)
			}
			if tc.wantLeaked && sample == "" {
				t.Fatalf("expected non-empty leaked sample")
			}
		})
	}
}

func TestStreamMarkupFilter_ChunkedDSMLAndThinkingNeverLeak(t *testing.T) {
	t.Run("think block stripped inline while keeping normal text and dsmlLeaked=false", func(t *testing.T) {
		raw := "Halo bro! <think>ini thinking internal</think>XAUUSD close < 3650 dan RR > 2.0 | tabel | belum valid."
		var out strings.Builder
		f := newStreamMarkupFilter(func(s string) error {
			out.WriteString(s)
			return nil
		})
		runes := []rune(raw)
		for i := 0; i < len(runes); i += 2 {
			end := i + 2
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
		if !f.Leaked() {
			t.Fatalf("expected filter.Leaked() == true")
		}
		if f.DSMLLeaked() {
			t.Fatalf("blok <think> tidak boleh menandai DSMLLeaked == true")
		}
		want := "Halo bro! XAUUSD close < 3650 dan RR > 2.0 | tabel | belum valid."
		if out.String() != want {
			t.Fatalf("stream output=%q want %q", out.String(), want)
		}
	})

	t.Run("prod malformed spaced DSML swallows parameter values until EOF", func(t *testing.T) {
		raw := `<｜DSML｜ calls> <｜DSML｜ invoke<｜DSML｜ invoke name="get_channel_signals"> ` +
			`<｜DSML｜ parameter<｜DSML｜ parameter name="date_wib" string="true">2026-12-13</｜DSML｜ parameter> ` +
			`<｜DSML｜ parameter name="limit" string="false">15</｜DSML｜ parameter> </｜DSML｜ invoke> </｜DSML｜ calls>`

		var out strings.Builder
		f := newStreamMarkupFilter(func(s string) error {
			out.WriteString(s)
			return nil
		})
		runes := []rune(raw)
		for i := 0; i < len(runes); i += 2 {
			end := i + 2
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

		if !f.Leaked() || !f.DSMLLeaked() {
			t.Fatalf("expected Leaked=true & DSMLLeaked=true, got leaked=%v dsml=%v", f.Leaked(), f.DSMLLeaked())
		}
		if got := out.String(); got != "" {
			t.Fatalf("tidak boleh ada sisa nilai parameter DSML yang lolos ke output stream, dapat: %q", got)
		}
	})

	t.Run("spaced DSML inside pipes triggers DSMLLeaked", func(t *testing.T) {
		raw := "Pembuka <｜ DSML ｜ calls>2026"
		var out strings.Builder
		f := newStreamMarkupFilter(func(s string) error {
			out.WriteString(s)
			return nil
		})
		for _, r := range raw {
			if err := f.Write(string(r)); err != nil {
				t.Fatalf("Write error: %v", err)
			}
		}
		if err := f.Flush(); err != nil {
			t.Fatalf("Flush error: %v", err)
		}
		if !f.DSMLLeaked() {
			t.Fatalf("expected DSMLLeaked == true")
		}
		if strings.Contains(out.String(), "2026") || strings.Contains(out.String(), "DSML") {
			t.Fatalf("parameter/markup bocor: %q", out.String())
		}
	})
}

func TestContainsDSMLMarkup_DistinguishesDSMLFromThinkAndNormalText(t *testing.T) {
	if ContainsDSMLMarkup("<think>mikir dulu</think>Jawaban normal") {
		t.Fatalf("blok <think> tidak boleh dianggap DSML")
	}
	if ContainsDSMLMarkup("Kalau bicara soal DSML di chat dan | kolom | harga < 3650") {
		t.Fatalf("teks normal tidak boleh false positive DSML")
	}
	for _, sample := range []string{
		`<｜DSML｜ calls><｜DSML｜ invoke name="x">`,
		`<|DSML|function_calls>`,
		`＜｜DSML｜ invoke＞`,
		`｜DSML｜calls>`,
		`<｜tool▁calls▁begin｜>{}`,
	} {
		if !ContainsDSMLMarkup(sample) {
			t.Fatalf("sample %q harus terdeteksi ContainsDSMLMarkup", sample)
		}
	}
}

func TestFlattenToolContextForFinalRound(t *testing.T) {
	orig := []ChatMessage{
		{Role: "system", Content: "sys"},
		{Role: "user", Content: "pertanyaan lama"},
		{Role: "assistant", ToolCalls: []ToolCall{{ID: "old_1", Type: "function", Function: ToolCallFunction{Name: "old_tool", Arguments: "{}"}}}},
		{Role: "tool", ToolCallID: "old_1", Name: "old_tool", Content: `{"old":true}`},
		{Role: "assistant", Content: "jawaban lama"},
		{Role: "user", Content: "rekap sinyal", Images: []ImagePart{{DataURI: "data:image/png;base64,AAA", MimeType: "image/png"}}},
		{Role: "assistant", ToolCalls: []ToolCall{{ID: "tc_1", Type: "function", Function: ToolCallFunction{Name: "get_channel_signals", Arguments: `{"limit":15}`}}}},
		{Role: "tool", ToolCallID: "tc_1", Name: "get_channel_signals", Content: `{"ok":true,"available_dates":["2026-12-18"]}`},
	}

	flat := FlattenToolContextForFinalRound(orig, "Jangan panggil tool lagi.")

	for _, m := range flat {
		if m.Role == "tool" {
			t.Fatalf("flattened messages masih memuat role=tool: %+v", m)
		}
		if len(m.ToolCalls) > 0 {
			t.Fatalf("flattened messages masih memuat ToolCalls: %+v", m)
		}
	}
	last := flat[len(flat)-1]
	if last.Role != "user" {
		t.Fatalf("pesan terakhir harus role=user, dapat: %s", last.Role)
	}
	if len(last.Images) != 1 {
		t.Fatalf("lampiran gambar pada pesan user harus tetap utuh")
	}
	for _, want := range []string{"rekap sinyal", "[DATA_TOOL_FINAL_SUDAH_LENGKAP]", `get_channel_signals({"limit":15})`, `available_dates`, "[INSTRUKSI_FINAL: Jangan panggil tool lagi.]"} {
		if !strings.Contains(last.Content, want) {
			t.Fatalf("flattened user content tidak memuat %q:\n%s", want, last.Content)
		}
	}
	// Pastikan slice orig tidak termutasi.
	if orig[5].Content != "rekap sinyal" {
		t.Fatalf("slice asal tidak boleh termutasi, dapat: %q", orig[5].Content)
	}
}

func TestErrorClassifiers(t *testing.T) {
	if !IsTimeoutError(context.DeadlineExceeded) {
		t.Fatalf("DeadlineExceeded harus dikenali sebagai timeout")
	}
	if !IsTimeoutError(errors.New("menghubungi commandcode: context deadline exceeded (Client.Timeout exceeded)")) {
		t.Fatalf("Client.Timeout harus dikenali sebagai timeout")
	}
	if !IsRateLimitError(&commandCodeError{Status: 429, Message: "too many requests"}) {
		t.Fatalf("429 harus dikenali sebagai rate limit")
	}
	if !IsUpstreamAuthOrBillingError(&commandCodeError{Status: 402, Message: "insufficient credit"}) {
		t.Fatalf("402 harus dikenali sebagai auth/billing")
	}
	if !IsUpstreamTransportError(&commandCodeError{Status: 503, Message: "service unavailable"}) {
		t.Fatalf("commandCodeError 503 harus dikenali sebagai upstream transport")
	}
}
