package runner

import (
	"math"
	"testing"
)

func TestConnectorSlippageGuard(t *testing.T) {
	tests := []struct {
		name         string
		symbol       string
		entry        float64
		sl           float64
		wantMinPrice float64
		wantMaxPrice float64
		// Simulasi rumus EA MT5 v1.21: slipPips <= maxPips * 3.0 dengan pip broker.
		legacyPip    float64
		sampleDrift  float64
		wantAccepted bool
	}{
		{
			name:         "XAUUSD SL $12.18 (insiden Eightcap 2.5K) harus terima drift $0.67",
			symbol:       "XAUUSD",
			entry:        3785.26,
			sl:           3773.08,
			wantMinPrice: 1.82,
			wantMaxPrice: 1.83,
			legacyPip:    0.01,
			sampleDrift:  0.67,
			wantAccepted: true,
		},
		{
			name:         "XAUUSD SL kecil $3.00 pakai minimum pair $0.75",
			symbol:       "XAUUSD",
			entry:        3785.00,
			sl:           3782.00,
			wantMinPrice: 0.749,
			wantMaxPrice: 0.751,
			legacyPip:    0.01,
			sampleDrift:  0.90,
			wantAccepted: false,
		},
		{
			name:         "EURUSD SL 16 pips pakai minimum pair 10 pips (0.0010)",
			symbol:       "EURUSD",
			entry:        1.08500,
			sl:           1.08340,
			wantMinPrice: 0.00099,
			wantMaxPrice: 0.00101,
			legacyPip:    0.0001,
			sampleDrift:  0.00060,
			wantAccepted: true,
		},
		{
			name:         "USTEC SL 110 poin pakai minimum pair 40 poin",
			symbol:       "USTEC",
			entry:        21000.0,
			sl:           20890.0,
			wantMinPrice: 39.9,
			wantMaxPrice: 40.1,
			legacyPip:    0.01,
			sampleDrift:  25.0,
			wantAccepted: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			gotPrice, gotPips := connectorSlippageGuard(tc.symbol, tc.entry, tc.sl)
			if gotPrice < tc.wantMinPrice || gotPrice > tc.wantMaxPrice {
				t.Fatalf("maxSlipPrice = %v, ingin di [%v, %v]", gotPrice, tc.wantMinPrice, tc.wantMaxPrice)
			}
			// Pastikan rumus EA lama (slipPips <= maxPips * 3.0) menerima/menolak sesuai harapan.
			slipPips := math.Abs(tc.sampleDrift) / tc.legacyPip
			accepted := slipPips <= gotPips*3.0
			if accepted != tc.wantAccepted {
				t.Fatalf("EA legacy accept=%v (slipPips=%.2f, limit=%.2f), ingin %v",
					accepted, slipPips, gotPips*3.0, tc.wantAccepted)
			}
		})
	}
}
