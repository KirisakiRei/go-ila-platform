package model_test

import (
	"testing"
	"time"

	"ila/backend/internal/model"
)

func TestParseILA2Setup_IRLSibiAndCISDModel1(t *testing.T) {
	now := time.Date(2026, 12, 23, 11, 15, 0, 0, time.UTC)
	sig := &model.Signal{
		SignalID:        "sig-ila2-1",
		Symbol:          "xauusd",
		StrategyVersion: "ila-2.0",
		EngineVersion:   "2.2.0",
		FeedSource:      "forexcom",
		Htf:             "4H",
		Ltf:             "15M",
		Direction:       "SELL",
		EntryPrice:      3604.54,
		StopLoss:        3609.90,
		TakeProfit:      3593.82,
		RiskReward:      2.0,
		Status:          model.SignalStatusReadyToEntry,
		PublishedAt:     now,
		HtfSweepJSON:    `{"detected":true,"direction":"SELL","fvg":{"type":"SIBI","top":3615.0,"bottom":3610.5},"sweepTime":"2026-12-23T08:00:00Z","details":"SIBI H4: C2 closure aktif pada SIBI di candle 2026-12-23 08:00 (acuan 3611.25)"}`,
		CisdJSON:        `{"detected":true,"direction":"SELL","cisdLevel":3605.10,"extremeSl":3609.90,"entryPrice":3604.54,"breakTime":"2026-12-23T11:15:00Z","details":"-CISD terkonfirmasi (CISD Model 1): close 3604.54 menembus level CISD (open) 3605.10 pada 2026-12-23 11:15; key level swing high 3609.20; SL 3609.90"}`,
	}

	got, ok := model.ParseILA2Setup(sig)
	if !ok || got == nil {
		t.Fatalf("expected parsed ILA 2.0 setup")
	}
	if got.Symbol != "XAUUSD" || got.Htf != "H4" || got.Ltf != "M15" || got.CycleName != "Daily Cycle" {
		t.Fatalf("unexpected identity: %+v", got)
	}
	if got.HtfKeyLevelType != "IRL" || got.HtfKeyLevelSubtype != "SIBI" || got.HtfKeyLevelPrice != 3611.25 {
		t.Fatalf("unexpected HTF key level: type=%q sub=%q price=%v", got.HtfKeyLevelType, got.HtfKeyLevelSubtype, got.HtfKeyLevelPrice)
	}
	if got.HtfFvgTop != 3615.0 || got.HtfFvgBottom != 3610.5 || got.HtfC2Time == nil {
		t.Fatalf("unexpected HTF FVG/C2 time: %+v", got)
	}
	if got.CisdModel != "MODEL_1" || got.CisdDirection != "-CISD" || got.LtfErlStatus != "VALID_SWEPT" {
		t.Fatalf("unexpected CISD fields: model=%q dir=%q erlStatus=%q", got.CisdModel, got.CisdDirection, got.LtfErlStatus)
	}
	if got.LtfErlType != "SWING_HIGH" || got.LtfErlPrice != 3609.20 || got.CisdLevel != 3605.10 || got.CisdExtremeSL != 3609.90 {
		t.Fatalf("unexpected LTF levels: %+v", got)
	}
	if _, ok3 := model.ParseILA3Setup(sig); ok3 {
		t.Fatalf("ILA 2.0 signal must not parse as ILA 3.0")
	}
}

func TestParseILA2Setup_SkipsWaitingAndILA3(t *testing.T) {
	waitSig := &model.Signal{
		SignalID:        "status-xau-h4-m15",
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-2.0",
		Status:          model.SignalStatusWaitLTFCISD,
		EntryPrice:      3600,
	}
	if _, ok := model.ParseILA2Setup(waitSig); ok {
		t.Fatalf("waiting radar signal must not create setup row")
	}

	ila3Sig := &model.Signal{
		SignalID:        "sig-ila3-1",
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-3.0",
		Htf:             "H4",
		Ltf:             "M15",
		Direction:       "BUY",
		EntryPrice:      3500,
		StopLoss:        3490,
		TakeProfit:      3520,
		RiskReward:      2,
		Status:          model.SignalStatusReadyToEntry,
		SetupType:       "ENTRY_1_REVERSAL",
		SequenceState:   "READY_ENTRY_1",
		QuarterInfo:     "Q2 Manipulation",
		SSMTResult:      "SSMT terkonfirmasi Q1-Q2",
		CriticalZoneTP:  3522,
		FinalZoneTP:     3535,
		HtfSweepJSON:    `{"detected":true,"direction":"BUY","details":"Swing Low H4 valid tersentuh (acuan 3488.50)"}`,
		CisdJSON:        `{"detected":true,"direction":"BUY","cisd_level":3498.5,"extreme_sl":3490.0,"details":"+CISD terkonfirmasi (CISD Model 2): close 3500.00"}`,
	}
	if _, ok := model.ParseILA2Setup(ila3Sig); ok {
		t.Fatalf("ILA 3.0 signal must not parse as ILA 2.0")
	}
	got3, ok := model.ParseILA3Setup(ila3Sig)
	if !ok || got3 == nil {
		t.Fatalf("expected parsed ILA 3.0 setup")
	}
	if got3.SetupType != "ENTRY_1_REVERSAL" || got3.HtfKeyLevelType != "ERL" || got3.HtfKeyLevelSubtype != "SWING_LOW" {
		t.Fatalf("unexpected ILA 3.0 HTF/setup: %+v", got3)
	}
	if !got3.SSMTConfirmed || got3.QuarterInfo != "Q2 Manipulation" || got3.CisdModel != "MODEL_2" || got3.FinalZoneTP != 3535 {
		t.Fatalf("unexpected ILA 3.0 fields: %+v", got3)
	}
}
