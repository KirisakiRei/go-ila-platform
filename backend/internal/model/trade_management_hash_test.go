package model

import "testing"

func TestCanonicalizeTradeManagementOrderIndependent(t *testing.T) {
	rr3 := 3.0001
	rr3b := 3.0

	_, rawA, hashA := CanonicalizeTradeManagement(
		&rr3,
		[]SLMoveRule{{TriggerR: 2, MoveSLToR: 1}, {TriggerR: 1, MoveSLToR: 0}},
		[]PartialCloseRule{{TriggerR: 2.5, Percent: 30}, {TriggerR: 1.5, Percent: 50}},
	)
	_, rawB, hashB := CanonicalizeTradeManagement(
		&rr3b,
		[]SLMoveRule{{TriggerR: 1, MoveSLToR: 0}, {TriggerR: 2, MoveSLToR: 1}},
		[]PartialCloseRule{{TriggerR: 1.5, Percent: 50}, {TriggerR: 2.5, Percent: 30}},
	)

	if hashA != hashB {
		t.Fatalf("hash berbeda untuk isi identik: %s vs %s (%s vs %s)", hashA, hashB, rawA, rawB)
	}
	if len(hashA) != 16 {
		t.Fatalf("panjang hash = %d, ingin 16", len(hashA))
	}

	// Nil slice vs empty slice harus menghasilkan hash identik.
	_, _, hashNil := CanonicalizeTradeManagement(nil, nil, nil)
	_, _, hashEmpty := CanonicalizeTradeManagement(nil, []SLMoveRule{}, []PartialCloseRule{})
	if hashNil != hashEmpty {
		t.Fatalf("nil vs empty slice menghasilkan hash berbeda: %s vs %s", hashNil, hashEmpty)
	}
}

func TestResolveAccountTradeManagement(t *testing.T) {
	rr3 := 3.0
	acct := &BrokerAccount{TargetRR: &rr3}
	acct.SetSLRules([]SLMoveRule{{TriggerR: 1, MoveSLToR: 0}})
	acct.SetPartialRules([]PartialCloseRule{{TriggerR: 1.5, Percent: 50}})

	t.Run("tanpa override mewarisi akun", func(t *testing.T) {
		res := ResolveAccountTradeManagement(acct, nil)
		if res.HasOverride {
			t.Fatalf("expected HasOverride=false")
		}
		if res.TargetRR == nil || *res.TargetRR != 3.0 {
			t.Fatalf("TargetRR = %v, ingin 3.0", res.TargetRR)
		}
		if len(res.SLRules) != 1 || len(res.PartialRules) != 1 {
			t.Fatalf("aturan tidak terwarisi: sl=%+v partial=%+v", res.SLRules, res.PartialRules)
		}
	})

	t.Run("override eksplisit kosong mematikan proteksi & target ke sinyal", func(t *testing.T) {
		zero := 0.0
		empty := "[]"
		res := ResolveAccountTradeManagement(acct, &TradeManagementOverride{
			TargetRR:         &zero,
			SLRulesJSON:      &empty,
			PartialRulesJSON: &empty,
		})
		if !res.HasOverride {
			t.Fatalf("expected HasOverride=true")
		}
		if res.TargetRR != nil {
			t.Fatalf("expected TargetRR nil (ikuti sinyal), got %v", *res.TargetRR)
		}
		if len(res.SLRules) != 0 || len(res.PartialRules) != 0 {
			t.Fatalf("expected empty rules, got sl=%+v partial=%+v", res.SLRules, res.PartialRules)
		}
	})

	t.Run("override kustom 5R dengan SL & partial sendiri", func(t *testing.T) {
		rr5 := 5.0
		slJSON := `[{"trigger_r":2,"move_sl_to_r":1},{"trigger_r":1,"move_sl_to_r":0}]`
		pcJSON := `[{"trigger_r":2.5,"percent":40}]`
		res := ResolveAccountTradeManagement(acct, &TradeManagementOverride{
			TargetRR:         &rr5,
			SLRulesJSON:      &slJSON,
			PartialRulesJSON: &pcJSON,
		})
		if res.TargetRR == nil || *res.TargetRR != 5.0 {
			t.Fatalf("TargetRR = %v, ingin 5.0", res.TargetRR)
		}
		if len(res.SLRules) != 2 || res.SLRules[0].TriggerR != 1 || res.SLRules[1].TriggerR != 2 {
			t.Fatalf("SLRules = %+v", res.SLRules)
		}
		if len(res.PartialRules) != 1 || res.PartialRules[0].Percent != 40 {
			t.Fatalf("PartialRules = %+v", res.PartialRules)
		}
	})
}

func TestOfficialPresetsMatchCanonical(t *testing.T) {
	presets := OfficialTradeManagementPresets()
	if len(presets) != 3 {
		t.Fatalf("jumlah preset resmi = %d, ingin 3", len(presets))
	}
	seen := map[string]bool{}
	for _, p := range presets {
		if len(p.Hash) != 16 {
			t.Fatalf("hash preset %s tidak 16 karakter: %q", p.ID, p.Hash)
		}
		if seen[p.Hash] {
			t.Fatalf("hash preset duplikat: %s", p.Hash)
		}
		seen[p.Hash] = true
		if _, ok := FindOfficialPresetByHash(p.Hash); !ok {
			t.Fatalf("FindOfficialPresetByHash gagal untuk %s", p.ID)
		}
	}
}
