package runner

import (
	"testing"

	"ila/backend/internal/model"
)

func TestEffectiveRiskEquityAndLotCalculation(t *testing.T) {
	acctDyn := model.BrokerAccount{
		RiskMode:       model.RiskModePercent,
		RiskPercent:    5,
		RiskBasis:      model.RiskBasisDynamic,
		RiskBaseEquity: 1000,
	}
	if got := acctDyn.EffectiveRiskEquity(732.36); got != 732.36 {
		t.Fatalf("mode dynamic harus pakai live equity 732.36, dapat %v", got)
	}

	acctInit := model.BrokerAccount{
		RiskMode:       model.RiskModePercent,
		RiskPercent:    5,
		RiskBasis:      model.RiskBasisInitialEquity,
		RiskBaseEquity: 1000,
	}
	if got := acctInit.EffectiveRiskEquity(732.36); got != 1000 {
		t.Fatalf("mode initial_equity harus pakai 1000, dapat %v", got)
	}

	// Bandingkan lot pada RiskPercent=1% (pagar MaxRiskPercent runner), SL jarak 5.0 poin @ 100/lot:
	// - dynamic 732.36 -> 7.3236 / 500 = 0.01 lot
	// - initial_equity 1000 -> 10.0 / 500 = 0.02 lot
	spec := LotSpec{
		ValuePerLotPerPrice: 100,
		MinLot:              0.01,
		MaxLot:              100,
		LotStep:             0.01,
	}
	calcDyn, err := CalculateLot(LotRequest{
		Equity:      acctDyn.EffectiveRiskEquity(732.36),
		RiskPercent: 1.0,
		EntryPrice:  3670.0,
		StopLoss:    3675.0,
		Spec:        spec,
	})
	if err != nil {
		t.Fatalf("CalculateLot dynamic error: %v", err)
	}
	calcInit, err := CalculateLot(LotRequest{
		Equity:      acctInit.EffectiveRiskEquity(732.36),
		RiskPercent: 1.0,
		EntryPrice:  3670.0,
		StopLoss:    3675.0,
		Spec:        spec,
	})
	if err != nil {
		t.Fatalf("CalculateLot initial_equity error: %v", err)
	}
	if calcDyn.Lots != 0.01 || calcInit.Lots != 0.02 {
		t.Fatalf("lots dynamic=%v (want 0.01), initial=%v (want 0.02)", calcDyn.Lots, calcInit.Lots)
	}
}
