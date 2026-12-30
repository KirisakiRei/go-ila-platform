package model

import (
	"encoding/json"
	"strings"
)

// ParseILA3Setup membangun baris SignalSetupILA3 terstruktur khusus untuk
// sinyal entry strategi ILA 3.0. Terpisah penuh dari ParseILA2Setup agar
// evolusi struktur data ILA 3.0 (Quarterly, SSMT, Multi-TP, dsb.) tidak pernah
// memengaruhi skema atau logika ILA 2.0.
func ParseILA3Setup(sig *Signal) (*SignalSetupILA3, bool) {
	if sig == nil || strings.TrimSpace(sig.SignalID) == "" {
		return nil, false
	}
	if strings.ToLower(strings.TrimSpace(sig.StrategyVersion)) != "ila-3.0" {
		return nil, false
	}
	if strings.HasPrefix(sig.SignalID, "status-") || IsWaitingSignalStatus(sig.Status) || sig.EntryPrice <= 0 {
		return nil, false
	}

	out := &SignalSetupILA3{
		SignalID:       sig.SignalID,
		Symbol:         strings.ToUpper(strings.TrimSpace(sig.Symbol)),
		FeedSource:     strings.ToUpper(strings.TrimSpace(sig.FeedSource)),
		EngineVersion:  strings.TrimSpace(sig.EngineVersion),
		Htf:            canonSetupTF(sig.Htf),
		Ltf:            canonSetupTF(sig.Ltf),
		CycleName:      ResolveCycleName(sig.Htf, sig.Ltf),
		Direction:      strings.ToUpper(strings.TrimSpace(sig.Direction)),
		SetupType:      strings.ToUpper(strings.TrimSpace(sig.SetupType)),
		SequenceState:  strings.ToUpper(strings.TrimSpace(sig.SequenceState)),
		QuarterInfo:    strings.TrimSpace(sig.QuarterInfo),
		SSMTResult:     strings.TrimSpace(sig.SSMTResult),
		SSMTConfirmed:  strings.TrimSpace(sig.SSMTResult) != "",
		HtfRawJSON:     strings.TrimSpace(sig.HtfSweepJSON),
		CisdRawJSON:    strings.TrimSpace(sig.CisdJSON),
		EntryPrice:     sig.EntryPrice,
		StopLoss:       sig.StopLoss,
		TakeProfit:     sig.TakeProfit,
		CriticalZoneTP: sig.CriticalZoneTP,
		FinalZoneTP:    sig.FinalZoneTP,
		RiskReward:     sig.RiskReward,
		EntryAt:        sig.PublishedAt,
		OutcomeStatus:  strings.ToUpper(strings.TrimSpace(sig.SetupEvalStatus)),
		OutcomeR:       sig.SetupEvalRLower,
		OutcomePrice:   sig.SetupEvalPrice,
		OutcomeAt:      sig.SetupEvalAt,
	}

	if out.HtfRawJSON != "" {
		var htf ila2HtfSweepPayload
		if json.Unmarshal([]byte(out.HtfRawJSON), &htf) == nil {
			out.HtfDetails = strings.TrimSpace(htf.Details)
			out.HtfKeyLevelType, out.HtfKeyLevelSubtype = parseILA2HTFKeyLevel(&htf)
			if htf.FVG != nil {
				out.HtfFvgTop = htf.FVG.Top
				out.HtfFvgBottom = htf.FVG.Bottom
			}
			out.HtfKeyLevelPrice = parseILA2HTFKeyLevelPrice(&htf, out.Direction)
		}
	}

	if out.CisdRawJSON != "" {
		var cisd ila2CisdPayload
		if json.Unmarshal([]byte(out.CisdRawJSON), &cisd) == nil {
			out.CisdDetails = strings.TrimSpace(cisd.Details)
			out.CisdLevel = firstNonZero(cisd.CISDLevel, cisd.CISDLevelAlt)
			out.CisdExtremeSL = firstNonZero(cisd.ExtremeSL, cisd.ExtremeSLAlt)
			out.CisdDirection = resolveCISDDirection(out.Direction, cisd.Direction, out.CisdDetails)
			out.CisdModel, _ = parseILA2CISDModel(cisd.Condition, out.CisdDetails)
			out.CisdBreakTime = parseISOOrRFC3339(firstNonEmpty(
				cisd.BreakTime,
				cisd.BreakTimeAlt,
				breakCandleTimestamp(cisd.BreakCandle),
				breakCandleTimestamp(cisd.BreakCandleAlt),
			))
		}
	}

	if out.SetupType == "" {
		switch {
		case strings.Contains(out.SequenceState, "ENTRY_1") || strings.Contains(strings.ToUpper(sig.Summary), "REVERSAL"):
			out.SetupType = "ENTRY_1_REVERSAL"
		case strings.Contains(out.SequenceState, "ENTRY_2") || strings.Contains(strings.ToUpper(sig.Summary), "RETRACE"):
			out.SetupType = "ENTRY_2_RETRACE"
		}
	}

	return out, true
}
