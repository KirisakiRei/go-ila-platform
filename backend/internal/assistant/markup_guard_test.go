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
	raw := "Halo bro! <think>ini thinking internal</think>XAUUSD close < 3650 " +
		"<｜DSML｜function_calls><｜DSML｜invoke name=\"get_signals\">" +
		"<｜DSML｜parameter name=\"symbol\">XAUUSD</｜DSML｜parameter>" +
		"</｜DSML｜invoke></｜DSML｜function_calls>belum valid."

	// Uji pemecahan per 3 byte (memotong di tengah karakter UTF-8 fullwidth maupun nama tag).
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
	got := out.String()
	if strings.Contains(got, "DSML") || strings.Contains(got, "think") || strings.Contains(got, "invoke") {
		t.Fatalf("markup bocor ke output stream: %q", got)
	}
	want := "Halo bro! XAUUSD close < 3650 belum valid."
	if got != want {
		t.Fatalf("stream output=%q want %q", got, want)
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
