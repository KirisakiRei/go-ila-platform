package knowledge

import (
	"strings"
	"testing"
)

func TestBaseSystemPromptLoadsAllFiles(t *testing.T) {
	prompt, err := BaseSystemPrompt()
	if err != nil {
		t.Fatalf("BaseSystemPrompt error: %v", err)
	}
	required := []string{
		"SOUL.md",
		"SKILLS.md",
		"MEMORY.md",
		"ila2/README.md",
		"ila2/key-level-irl.md",
		"ila2/key-level-erl.md",
		"ila2/c2-closure-irl.md",
		"ila2/c2-closure-erl.md",
		"ila2/cisd.md",
		"ila2/time-cycle.md",
		"ila2/alur-entry.md",
		"ila2/diagram.md",
	}
	for _, marker := range required {
		if !strings.Contains(prompt, "<!-- FILE: "+marker+" -->") {
			t.Fatalf("dokumen %s tidak termuat di BaseSystemPrompt", marker)
		}
	}
	for _, s := range []string{
		"1 candle tepat sebelum candle yang sedang dievaluasi",
		"C2 Aktif Menjadi Swing High",
		"Swing Low yang Berasal dari C2 pada BISI",
		"CISD model 1",
		"High C2 (bearish) atau low C2 (bullish) tidak boleh tersentuh",
		"CISD yang terbentuk setelah itu tidak dipakai",
		"Sapuan, Level CISD, dan Stop Loss",
		"tidak memindahkan SL maupun level CISD",
	} {
		if !strings.Contains(prompt, s) {
			t.Fatalf("BaseSystemPrompt kehilangan aturan C2/diagram terbaru: %q", s)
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
