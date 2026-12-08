package model

import (
	"math"
	"testing"
)

func TestResolveTakeProfit(t *testing.T) {
	t.Run("nil targetRR keeps signal TP", func(t *testing.T) {
		tp, rr := ResolveTakeProfit("BUY", 3000, 2990, 3020, nil)
		if tp != 3020 || rr != 2.0 {
			t.Fatalf("got tp=%.2f rr=%.2f, want 3020, 2.0", tp, rr)
		}
	})

	t.Run("custom 4.5R BUY and 6R SELL", func(t *testing.T) {
		r45 := 4.5
		tpBuy, rrBuy := ResolveTakeProfit("BUY", 3000, 2990, 3020, &r45)
		if math.Abs(tpBuy-3045) > 1e-6 || rrBuy != 4.5 {
			t.Fatalf("BUY got tp=%.5f rr=%.2f, want 3045, 4.5", tpBuy, rrBuy)
		}

		r6 := 6.0
		tpSell, rrSell := ResolveTakeProfit("SELL", 1.1000, 1.1050, 1.0900, &r6)
		if math.Abs(tpSell-1.0700) > 1e-6 || rrSell != 6.0 {
			t.Fatalf("SELL got tp=%.5f rr=%.2f, want 1.0700, 6.0", tpSell, rrSell)
		}
	})
}

func TestEffectiveRulesLegacyVsExplicitEmpty(t *testing.T) {
	legacy := &BrokerAccount{
		BreakevenEnabled:     true,
		BreakevenTriggerR:    1.25,
		PartialCloseEnabled:  true,
		PartialClosePercent:  40,
		PartialCloseTriggerR: 1.5,
	}
	sl := legacy.EffectiveSLRules()
	if len(sl) != 1 || sl[0].TriggerR != 1.25 || sl[0].MoveSLToR != 0 {
		t.Fatalf("legacy SL rules = %+v, want [{1.25 0}]", sl)
	}
	pc := legacy.EffectivePartialRules()
	if len(pc) != 1 || pc[0].TriggerR != 1.5 || pc[0].Percent != 40 {
		t.Fatalf("legacy partial rules = %+v, want [{1.5 40}]", pc)
	}

	// Explicit empty JSON must NOT fall back to legacy columns.
	disabled := &BrokerAccount{
		BreakevenEnabled:    true,
		BreakevenTriggerR:   1.0,
		PartialCloseEnabled: true,
		PartialClosePercent: 50,
		SLRulesJSON:         "[]",
		PartialRulesJSON:    "[]",
	}
	if len(disabled.EffectiveSLRules()) != 0 {
		t.Fatalf("explicit empty SL rules should return empty, got %+v", disabled.EffectiveSLRules())
	}
	if len(disabled.EffectivePartialRules()) != 0 {
		t.Fatalf("explicit empty partial rules should return empty, got %+v", disabled.EffectivePartialRules())
	}

	// SetSLRules & SetPartialRules sort by trigger and sync legacy step 1.
	a := &BrokerAccount{}
	a.SetSLRules([]SLMoveRule{{TriggerR: 2, MoveSLToR: 1}, {TriggerR: 1, MoveSLToR: 0}})
	if !a.BreakevenEnabled || a.BreakevenTriggerR != 1 {
		t.Fatalf("legacy sync failed: enabled=%v trigger=%v", a.BreakevenEnabled, a.BreakevenTriggerR)
	}
	gotSL := a.EffectiveSLRules()
	if len(gotSL) != 2 || gotSL[0].TriggerR != 1 || gotSL[1].TriggerR != 2 {
		t.Fatalf("sorted SL rules = %+v", gotSL)
	}
}
