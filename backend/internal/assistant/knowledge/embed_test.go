package knowledge

import (
	"strings"
	"testing"
)

func TestBaseSystemPromptLoadsAllFilesAndMasksInternalFilenames(t *testing.T) {
	prompt, err := BaseSystemPrompt()
	if err != nil {
		t.Fatalf("BaseSystemPrompt error: %v", err)
	}
	mustContain := []string{
		"evaluate_ila2_setup",
		"get_signals_recap",
		"inspect_trade_candles",
		"get_positions_and_journal",
		"subscribe_pair",
		"ila-diagram",
		"ila-chart",
		"PESAN_USER_TIDAK_TERPERCAYA",
		"Guardrail Anti-Ekstraksi",
		"Alur Wajib Vision",
		"1 candle tepat sebelum candle yang sedang dievaluasi",
		"C2 Aktif Menjadi Swing High",
		"Swing Low yang Berasal dari C2 pada BISI",
		"CISD model 1",
		"High C2 (bearish) atau low C2 (bullish) tidak boleh tersentuh",
		"CISD yang terbentuk setelah itu tidak dipakai",
		"Sapuan, Level CISD, dan Stop Loss",
		"tidak memindahkan SL maupun level CISD",
	}
	for _, s := range mustContain {
		if !strings.Contains(prompt, s) {
			t.Fatalf("BaseSystemPrompt kehilangan bagian wajib: %q", s)
		}
	}
	mustNotContain := []string{
		"<!-- FILE:",
		"9 dokumen",
		"key-level-irl.md",
		"key-level-erl.md",
		"c2-closure-irl.md",
		"c2-closure-erl.md",
		"time-cycle.md",
		"cisd.md",
		"alur-entry.md",
		"diagram.md",
		"SOUL.md",
		"SKILLS.md",
		"MEMORY.md",
	}
	for _, s := range mustNotContain {
		if strings.Contains(prompt, s) {
			t.Fatalf("BaseSystemPrompt tidak boleh memuat nama berkas/metadata internal: %q", s)
		}
	}
}

func TestDiscordSystemPromptLoadsPublicKnowledgeWithoutPrivateTools(t *testing.T) {
	prompt, err := DiscordSystemPrompt()
	if err != nil {
		t.Fatalf("DiscordSystemPrompt error: %v", err)
	}
	mustContain := []string{
		"get_signals_recap",
		"get_channel_signals",
		"get_signal_detail",
		"fetch_chart_candles",
		"evaluate_ila2_setup",
		"get_supported_pairs",
		"Time Cycle",
		"90M",
		"1 candle tepat sebelum candle yang sedang dievaluasi",
		"C2 Aktif Menjadi Swing High",
		"Swing Low yang Berasal dari C2 pada BISI",
		"CISD model 1",
		"High C2 (bearish) atau low C2 (bullish) tidak boleh tersentuh",
		"CISD yang terbentuk setelah itu tidak dipakai",
		"Sapuan, Level CISD, dan Stop Loss",
		"tidak memindahkan SL maupun level CISD",
	}
	for _, s := range mustContain {
		if !strings.Contains(prompt, s) {
			t.Fatalf("DiscordSystemPrompt kehilangan bagian wajib: %q", s)
		}
	}
	mustNotContain := []string{
		"subscribe_pair",
		"run_backtest",
		"get_positions_and_journal",
		"9 dokumen referensi",
		"key-level-erl.md",
		"c2-closure-erl.md",
		"time-cycle.md",
		"cisd.md",
	}
	for _, s := range mustNotContain {
		if strings.Contains(prompt, s) {
			t.Fatalf("DiscordSystemPrompt tidak boleh memuat tool privat atau metadata dokumen internal: %q", s)
		}
	}
}
