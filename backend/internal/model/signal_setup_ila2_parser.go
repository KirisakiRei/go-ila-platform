package model

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type ila2HtfSweepPayload struct {
	Detected     bool   `json:"detected"`
	Direction    string `json:"direction"`
	KeyLevelKind string `json:"key_level_kind"`
	KeyLevelAlt  string `json:"keyLevelKind"`
	Details      string `json:"details"`
	SweepTime    string `json:"sweep_time"`
	SweepTimeAlt string `json:"sweepTime"`
	FVG          *struct {
		Type   string  `json:"type"`
		Top    float64 `json:"top"`
		Bottom float64 `json:"bottom"`
	} `json:"fvg"`
	SweepCandle *struct {
		Timestamp string  `json:"timestamp"`
		High      float64 `json:"high"`
		Low       float64 `json:"low"`
	} `json:"sweep_candle"`
	SweepCandleAlt *struct {
		Timestamp string  `json:"timestamp"`
		High      float64 `json:"high"`
		Low       float64 `json:"low"`
	} `json:"sweepCandle"`
	SweptCandle *struct {
		High float64 `json:"high"`
		Low  float64 `json:"low"`
	} `json:"swept_candle"`
	SweptCandleAlt *struct {
		High float64 `json:"high"`
		Low  float64 `json:"low"`
	} `json:"sweptCandle"`
}

type ila2CisdPayload struct {
	Detected     bool    `json:"detected"`
	Direction    string  `json:"direction"`
	Condition    string  `json:"condition"`
	CISDLevel    float64 `json:"cisd_level"`
	CISDLevelAlt float64 `json:"cisdLevel"`
	ExtremeSL    float64 `json:"extreme_sl"`
	ExtremeSLAlt float64 `json:"extremeSl"`
	EntryPrice   float64 `json:"entry_price"`
	Details      string  `json:"details"`
	BreakTime    string  `json:"break_time"`
	BreakTimeAlt string  `json:"breakTime"`
	BreakCandle  *struct {
		Timestamp string `json:"timestamp"`
	} `json:"break_candle"`
	BreakCandleAlt *struct {
		Timestamp string `json:"timestamp"`
	} `json:"breakCandle"`
}

var (
	reILA2Acuan       = regexp.MustCompile(`(?i)\(acuan\s+(-?[\d.,]+)\)`)
	reILA2LtfKeyLevel = regexp.MustCompile(`(?i)key level\s+(swing high|swing low)\s+(-?[\d.,]+)`)
	reILA2Model1      = regexp.MustCompile(`(?i)(KONDISI_1|model\s*1\b)`)
	reILA2Model2      = regexp.MustCompile(`(?i)(KONDISI_2|model\s*2\b)`)
	reILA2Model3      = regexp.MustCompile(`(?i)(KONDISI_3|model\s*3\b)`)
)

// ParseILA2Setup membangun baris SignalSetupILA2 terstruktur dari satu Signal
// entry ILA 2.0. Mengembalikan (nil, false) untuk sinyal strategi lain atau
// baris status radar (WAIT_* / tanpa harga entry).
//
// shortcut: parses deterministic engine details strings when proto omits explicit
// key_level_kind / cisd_model fields; prefers explicit JSON fields when present.
func ParseILA2Setup(sig *Signal) (*SignalSetupILA2, bool) {
	if sig == nil || strings.TrimSpace(sig.SignalID) == "" {
		return nil, false
	}
	strat := strings.ToLower(strings.TrimSpace(sig.StrategyVersion))
	if strat != "" && strat != "ila-2.0" {
		return nil, false
	}
	if strings.HasPrefix(sig.SignalID, "status-") || IsWaitingSignalStatus(sig.Status) || sig.EntryPrice <= 0 {
		return nil, false
	}

	out := &SignalSetupILA2{
		SignalID:      sig.SignalID,
		Symbol:        strings.ToUpper(strings.TrimSpace(sig.Symbol)),
		FeedSource:    strings.ToUpper(strings.TrimSpace(sig.FeedSource)),
		EngineVersion: strings.TrimSpace(sig.EngineVersion),
		Htf:           canonSetupTF(sig.Htf),
		Ltf:           canonSetupTF(sig.Ltf),
		CycleName:     ResolveCycleName(sig.Htf, sig.Ltf),
		Direction:     strings.ToUpper(strings.TrimSpace(sig.Direction)),
		HtfRawJSON:    strings.TrimSpace(sig.HtfSweepJSON),
		CisdRawJSON:   strings.TrimSpace(sig.CisdJSON),
		EntryPrice:    sig.EntryPrice,
		StopLoss:      sig.StopLoss,
		TakeProfit:    sig.TakeProfit,
		RiskReward:    sig.RiskReward,
		EntryAt:       sig.PublishedAt,
		OutcomeStatus: strings.ToUpper(strings.TrimSpace(sig.SetupEvalStatus)),
		OutcomeR:      sig.SetupEvalRLower,
		OutcomePrice:  sig.SetupEvalPrice,
		OutcomeAt:     sig.SetupEvalAt,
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
			out.HtfC2Time = parseISOOrRFC3339(firstNonEmpty(
				htf.SweepTime,
				htf.SweepTimeAlt,
				candleTimestamp(htf.SweepCandle),
				candleTimestamp(htf.SweepCandleAlt),
			))
			upper := strings.ToUpper(out.HtfDetails)
			if strings.Contains(upper, "BERALIH KE ERL") || strings.Contains(upper, "HANDOFF") {
				out.HtfSwitchedToERL = true
			}
		}
	}

	if out.CisdRawJSON != "" {
		var cisd ila2CisdPayload
		if json.Unmarshal([]byte(out.CisdRawJSON), &cisd) == nil {
			out.CisdDetails = strings.TrimSpace(cisd.Details)
			out.CisdLevel = firstNonZero(cisd.CISDLevel, cisd.CISDLevelAlt)
			out.CisdExtremeSL = firstNonZero(cisd.ExtremeSL, cisd.ExtremeSLAlt)
			out.CisdDirection = resolveCISDDirection(out.Direction, cisd.Direction, out.CisdDetails)
			out.CisdModel, out.LtfErlStatus = parseILA2CISDModel(cisd.Condition, out.CisdDetails)
			out.LtfErlType, out.LtfErlPrice = parseILA2LTFERL(out.CisdDetails)
			out.CisdBreakTime = parseISOOrRFC3339(firstNonEmpty(
				cisd.BreakTime,
				cisd.BreakTimeAlt,
				breakCandleTimestamp(cisd.BreakCandle),
				breakCandleTimestamp(cisd.BreakCandleAlt),
			))
		}
	}

	return out, true
}

func parseILA2HTFKeyLevel(htf *ila2HtfSweepPayload) (kind, subtype string) {
	if htf == nil {
		return "", ""
	}
	if htf.FVG != nil {
		switch strings.ToUpper(strings.TrimSpace(htf.FVG.Type)) {
		case "SIBI":
			return "IRL", "SIBI"
		case "BISI":
			return "IRL", "BISI"
		default:
			if htf.FVG.Top != 0 || htf.FVG.Bottom != 0 {
				kind = "IRL"
			}
		}
	}
	for _, explicit := range []string{htf.KeyLevelKind, htf.KeyLevelAlt} {
		switch strings.ToUpper(strings.TrimSpace(explicit)) {
		case "IRL":
			kind = "IRL"
		case "ERL":
			kind = "ERL"
		}
	}
	upper := strings.ToUpper(htf.Details)
	switch {
	case strings.Contains(upper, "SIBI"):
		return "IRL", "SIBI"
	case strings.Contains(upper, "BISI"):
		return "IRL", "BISI"
	case strings.Contains(upper, "SWING HIGH"):
		return "ERL", "SWING_HIGH"
	case strings.Contains(upper, "SWING LOW"):
		return "ERL", "SWING_LOW"
	}
	if kind == "" {
		if strings.Contains(upper, "IRL") || strings.Contains(upper, "FVG") {
			kind = "IRL"
		} else if strings.Contains(upper, "ERL") {
			kind = "ERL"
		}
	}
	return kind, subtype
}

func parseILA2HTFKeyLevelPrice(htf *ila2HtfSweepPayload, direction string) float64 {
	if htf == nil {
		return 0
	}
	if m := reILA2Acuan.FindStringSubmatch(htf.Details); len(m) == 2 {
		if v, ok := parseLocaleFloat(m[1]); ok && v > 0 {
			return v
		}
	}
	swept := htf.SweptCandle
	if swept == nil {
		swept = htf.SweptCandleAlt
	}
	if swept != nil {
		if direction == "SELL" && swept.High > 0 {
			return swept.High
		}
		if direction == "BUY" && swept.Low > 0 {
			return swept.Low
		}
	}
	if htf.FVG != nil {
		if direction == "SELL" && htf.FVG.Bottom > 0 {
			return htf.FVG.Bottom
		}
		if direction == "BUY" && htf.FVG.Top > 0 {
			return htf.FVG.Top
		}
	}
	return 0
}

func parseILA2CISDModel(condition, details string) (modelName, ltfErlStatus string) {
	src := strings.TrimSpace(condition)
	if src == "" {
		src = details
	}
	switch {
	case reILA2Model1.MatchString(src):
		return "MODEL_1", "VALID_SWEPT"
	case reILA2Model2.MatchString(src):
		return "MODEL_2", "FTM_IFVG"
	case reILA2Model3.MatchString(src):
		return "MODEL_3", "FTM_SWING"
	default:
		return "", ""
	}
}

func parseILA2LTFERL(details string) (erlType string, price float64) {
	m := reILA2LtfKeyLevel.FindStringSubmatch(details)
	if len(m) != 3 {
		return "", 0
	}
	switch strings.ToUpper(strings.TrimSpace(m[1])) {
	case "SWING HIGH":
		erlType = "SWING_HIGH"
	case "SWING LOW":
		erlType = "SWING_LOW"
	}
	if v, ok := parseLocaleFloat(m[2]); ok {
		price = v
	}
	return erlType, price
}

func resolveCISDDirection(signalDir, cisdDir, details string) string {
	upper := strings.ToUpper(details)
	if strings.Contains(upper, "-CISD") {
		return "-CISD"
	}
	if strings.Contains(upper, "+CISD") {
		return "+CISD"
	}
	switch strings.ToUpper(strings.TrimSpace(firstNonEmpty(cisdDir, signalDir))) {
	case "SELL", "BEARISH":
		return "-CISD"
	case "BUY", "BULLISH":
		return "+CISD"
	default:
		return ""
	}
}

func parseLocaleFloat(raw string) (float64, bool) {
	clean := strings.TrimSpace(raw)
	if clean == "" {
		return 0, false
	}
	// Format engine memakai titik desimal; bila ada koma sebagai pemisah desimal
	// tanpa titik, ubah menjadi titik agar tetap terbaca aman.
	if strings.Contains(clean, ",") && !strings.Contains(clean, ".") {
		clean = strings.ReplaceAll(clean, ",", ".")
	} else {
		clean = strings.ReplaceAll(clean, ",", "")
	}
	v, err := strconv.ParseFloat(clean, 64)
	if err != nil {
		return 0, false
	}
	return v, true
}

func parseISOOrRFC3339(raw string) *time.Time {
	clean := strings.TrimSpace(raw)
	if clean == "" {
		return nil
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if t, err := time.Parse(layout, clean); err == nil {
			utc := t.UTC()
			return &utc
		}
	}
	return nil
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}

func firstNonZero(values ...float64) float64 {
	for _, v := range values {
		if v != 0 {
			return v
		}
	}
	return 0
}

func candleTimestamp(c *struct {
	Timestamp string  `json:"timestamp"`
	High      float64 `json:"high"`
	Low       float64 `json:"low"`
}) string {
	if c == nil {
		return ""
	}
	return c.Timestamp
}

func breakCandleTimestamp(c *struct {
	Timestamp string `json:"timestamp"`
}) string {
	if c == nil {
		return ""
	}
	return c.Timestamp
}
