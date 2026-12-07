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
