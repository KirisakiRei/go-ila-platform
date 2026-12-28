package knowledge

import (
	"strings"
	"testing"
)

func TestDiscordILA3SystemPromptLoadsCompleteKnowledgeIndependently(t *testing.T) {
	prompt, err := DiscordILA3SystemPrompt()
	if err != nil {
		t.Fatalf("DiscordILA3SystemPrompt error: %v", err)
	}
	if len(prompt) < 10000 {
		t.Fatalf("DiscordILA3SystemPrompt terlalu pendek (%d byte)", len(prompt))
	}

	mustContain := []string{
		"ILA AI 3.0",
		"evaluate_ila3_setup",
		"fetch_chart_candles",
		"get_ila3_signals",
		"get_ila3_signal_detail",
		"Quarterly Theory",
		"SSMT",
		"q_masuk",
		"ila-3.0-v3.2.1",
		"RR 1:2",
		"CISD model 1",
		"CISD model 2",
		"CISD model 3",
		"18:00 NY",
	}
	for _, s := range mustContain {
		if !strings.Contains(prompt, s) {
			t.Fatalf("DiscordILA3SystemPrompt kehilangan bagian wajib: %q", s)
		}
	}

	// Pastikan tidak mengandung aturan C2 Closure milik ILA 2.0 maupun aturan lama Opsi 1B.
	mustNotContain := []string{
		"evaluate_ila2_setup",
		"c2-closure-erl.md",
		"c2-closure-irl.md",
		"SSMT baru sah setelah swing pada quarter yang lebih baru terkonfirmasi",
	}
	for _, s := range mustNotContain {
		if strings.Contains(prompt, s) {
			t.Fatalf("DiscordILA3SystemPrompt tidak boleh memuat konten usang/ILA 2.0: %q", s)
		}
	}
}
