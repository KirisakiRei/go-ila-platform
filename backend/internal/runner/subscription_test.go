package runner

import (
	"reflect"
	"testing"
)

func TestDiffRequirements(t *testing.T) {
	cases := []struct {
		name         string
		old, current []string
		added        []string
		removed      []string
	}{
		{
			name:    "langganan pertama",
			old:     nil,
			current: []string{"EURUSD", "XAUUSD"},
			added:   []string{"EURUSD", "XAUUSD"},
		},
		{
			name:    "tidak ada perubahan",
			old:     []string{"XAUUSD"},
			current: []string{"XAUUSD"},
		},
		{
			name:    "simbol ditambah",
			old:     []string{"XAUUSD"},
			current: []string{"XAUUSD", "USTEC"},
			added:   []string{"USTEC"},
		},
		{
			name:    "simbol dilepas",
			old:     []string{"EURUSD", "XAUUSD"},
			current: []string{"XAUUSD"},
			removed: []string{"EURUSD"},
		},
		{
			name:    "semua berubah",
			old:     []string{"EURUSD"},
			current: []string{"USTEC"},
			added:   []string{"USTEC"},
			removed: []string{"EURUSD"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			added, removed := DiffRequirements(tc.old, tc.current)

			if !reflect.DeepEqual(added, tc.added) {
				t.Fatalf("added = %v, ingin %v", added, tc.added)
			}
			if !reflect.DeepEqual(removed, tc.removed) {
				t.Fatalf("removed = %v, ingin %v", removed, tc.removed)
			}
		})
	}
}

// Beberapa user pada simbol sama tetap menghasilkan satu entri.
func TestDiffRequirementsDeduplicates(t *testing.T) {
	added, _ := DiffRequirements(nil, []string{"XAUUSD", "XAUUSD"})
	if len(added) != 1 {
		t.Fatalf("added = %v, ingin satu entri", added)
	}
}

func TestFormatAndSplitFeedTarget(t *testing.T) {
	if got := formatFeedTarget("OANDA", "NZDUSD"); got != "OANDA:NZDUSD" {
		t.Fatalf("formatFeedTarget = %q, ingin OANDA:NZDUSD", got)
	}
	if got := formatFeedTarget("", "XAUUSD"); got != "XAUUSD" {
		t.Fatalf("formatFeedTarget kosong = %q, ingin XAUUSD", got)
	}
	sym, feed := splitFeedTarget("BINANCE_FUTURES:BTCUSDT")
	if sym != "BTCUSDT" || feed != "BINANCE_FUTURES" {
		t.Fatalf("splitFeedTarget = (%q, %q)", sym, feed)
	}
	enabled := map[string]bool{"FOREXCOM:NZDUSD": true}
	if !isTargetEnabled(enabled, "NZDUSD", "FOREXCOM") {
		t.Error("FOREXCOM:NZDUSD harus aktif")
	}
	if isTargetEnabled(enabled, "NZDUSD", "OANDA") {
		t.Error("OANDA:NZDUSD tidak aktif di gate, harus ditolak")
	}
}

func TestNormalizeEmptyFeedTargets(t *testing.T) {
	t.Run("buang simbol polos bila target ber-feed sudah ada", func(t *testing.T) {
		byStrategy := map[string]map[string]bool{
			"ila-2.0": {"FOREXCOM:XAUUSD": true, "XAUUSD": true},
			"ila-3.0": {"OANDA:XAUUSD": true, "XAUUSD": true},
		}
		enabled := map[string]bool{"FOREXCOM:XAUUSD": true, "OANDA:XAUUSD": true}

		normalizeEmptyFeedTargets(byStrategy, enabled)

		if !reflect.DeepEqual(byStrategy["ila-2.0"], map[string]bool{"FOREXCOM:XAUUSD": true}) {
			t.Fatalf("ila-2.0 = %v, ingin hanya FOREXCOM:XAUUSD", byStrategy["ila-2.0"])
		}
		if !reflect.DeepEqual(byStrategy["ila-3.0"], map[string]bool{"OANDA:XAUUSD": true}) {
			t.Fatalf("ila-3.0 = %v, ingin hanya OANDA:XAUUSD", byStrategy["ila-3.0"])
		}
	})

	t.Run("selaraskan simbol polos legacy ke katalog berkualifikasi", func(t *testing.T) {
		byStrategy := map[string]map[string]bool{
			"ila-2.0": {"XAUUSD": true},
		}
		enabled := map[string]bool{"FOREXCOM:XAUUSD": true}

		normalizeEmptyFeedTargets(byStrategy, enabled)

		if !reflect.DeepEqual(byStrategy["ila-2.0"], map[string]bool{"FOREXCOM:XAUUSD": true}) {
			t.Fatalf("ila-2.0 = %v, ingin FOREXCOM:XAUUSD", byStrategy["ila-2.0"])
		}
	})

	t.Run("tetap utuh untuk gate polos di pengujian lama", func(t *testing.T) {
		byStrategy := map[string]map[string]bool{
			"ila-2.0": {"XAUUSD": true},
		}
		enabled := map[string]bool{"XAUUSD": true}

		normalizeEmptyFeedTargets(byStrategy, enabled)

		if !reflect.DeepEqual(byStrategy["ila-2.0"], map[string]bool{"XAUUSD": true}) {
			t.Fatalf("ila-2.0 = %v, ingin XAUUSD tetap utuh", byStrategy["ila-2.0"])
		}
	})
}
