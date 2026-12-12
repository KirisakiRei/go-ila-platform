package model

import (
	"encoding/json"
	"strings"
)

type htfSweepFilterPayload struct {
	Direction    string `json:"direction"`
	KeyLevelKind string `json:"key_level_kind"`
	KeyLevelAlt  string `json:"keyLevelKind"`
	Details      string `json:"details"`
	FVG          *struct {
		Type   string  `json:"type"`
		Top    float64 `json:"top"`
		Bottom float64 `json:"bottom"`
	} `json:"fvg"`
}

// SignalBias menurunkan bias arah ("bullish", "bearish", atau "") dari kolom
// direction dan payload htf_sweep_json. Nilai "" berarti arah belum terbentuk
// (mis. radar WAIT_HTF_SWEEP dengan arah NEUTRAL).
func SignalBias(direction, htfSweepJSON string) string {
	switch strings.ToUpper(strings.TrimSpace(direction)) {
	case "BUY", "BULLISH":
		return BiasFilterBullish
	case "SELL", "BEARISH":
		return BiasFilterBearish
	}
	if strings.TrimSpace(htfSweepJSON) == "" {
		return ""
	}
	var p htfSweepFilterPayload
	if json.Unmarshal([]byte(htfSweepJSON), &p) != nil {
		return ""
	}
	switch strings.ToUpper(strings.TrimSpace(p.Direction)) {
	case "BUY", "BULLISH":
		return BiasFilterBullish
	case "SELL", "BEARISH":
		return BiasFilterBearish
	}
	return ""
}

// SignalHTFType menurunkan jenis key level HTF ("erl", "irl", atau "") dari
// payload htf_sweep_json.
//
// shortcut: engine proto currently omits key_level_kind so IRL/ERL is inferred
// from FVG presence and deterministic details text; prefers explicit key_level_kind
// once engine proto ships it.
func SignalHTFType(htfSweepJSON string) string {
	raw := strings.TrimSpace(htfSweepJSON)
	if raw == "" {
		return ""
	}
	var p htfSweepFilterPayload
	if json.Unmarshal([]byte(raw), &p) != nil {
		return ""
	}
	for _, explicit := range []string{p.KeyLevelKind, p.KeyLevelAlt} {
		switch strings.ToUpper(strings.TrimSpace(explicit)) {
		case "IRL":
			return HTFTypeFilterIRL
		case "ERL":
			return HTFTypeFilterERL
		}
	}
	if p.FVG != nil && (strings.TrimSpace(p.FVG.Type) != "" || p.FVG.Top != 0 || p.FVG.Bottom != 0) {
		return HTFTypeFilterIRL
	}
	d := strings.ToUpper(strings.TrimSpace(p.Details))
	if d == "" {
		return ""
	}
	if strings.Contains(d, "SIBI") || strings.Contains(d, "BISI") || strings.Contains(d, "IRL") || strings.Contains(d, "FVG") {
		return HTFTypeFilterIRL
	}
	if strings.Contains(d, "SWING HIGH") || strings.Contains(d, "SWING LOW") || strings.Contains(d, "ERL") {
		return HTFTypeFilterERL
	}
	return ""
}

// MatchesCycleFilter memeriksa apakah sinyal/radar lolos filter bias dan tipe HTF.
//
// Bila sinyal belum memiliki arah atau key level (status scanning awal / NEUTRAL,
// atau payload strategi yang belum mencantumkan ERL/IRL), dimensi yang belum
// terisi dianggap tidak melanggar filter agar radar idle tetap tampil bersih.
func MatchesCycleFilter(biasFilter, htfTypeFilter, direction, htfSweepJSON string) bool {
	bf, ok := NormalizeBiasFilter(biasFilter)
	if !ok {
		bf = BiasFilterBoth
	}
	hf, ok := NormalizeHTFTypeFilter(htfTypeFilter)
	if !ok {
		hf = HTFTypeFilterBoth
	}
	if bf == BiasFilterBoth && hf == HTFTypeFilterBoth {
		return true
	}

	if bf != BiasFilterBoth {
		sigBias := SignalBias(direction, htfSweepJSON)
		if sigBias != "" && sigBias != bf {
			return false
		}
	}
	if hf != HTFTypeFilterBoth {
		sigHTF := SignalHTFType(htfSweepJSON)
		if sigHTF != "" && sigHTF != hf {
			return false
		}
	}
	return true
}
