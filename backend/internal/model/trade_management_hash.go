package model

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	TradeStyleConservative = "conservative"
	TradeStyleBalanced     = "balanced"
	TradeStyleRunner       = "runner"
)

// TradeManagementSnapshot adalah representasi kanonik satu konfigurasi Trade Management
// yang dipakai untuk fingerprinting (trade_mgmt_hash) dan evaluasi proteksi posisi.
type TradeManagementSnapshot struct {
	TargetRR     float64            `json:"target_rr"`
	SLRules      []SLMoveRule       `json:"sl_rules"`
	PartialRules []PartialCloseRule `json:"partial_rules"`
}

// TradeManagementOverride adalah nilai override opsional pada level pair & time cycle.
// Seluruh field bernilai nil berarti mewarisi setelan Default Akun.
type TradeManagementOverride struct {
	TargetRR         *float64
	SLRulesJSON      *string
	PartialRulesJSON *string
}

// HasOverride melaporkan apakah minimal satu field override terpasang.
func (o *TradeManagementOverride) HasOverride() bool {
	if o == nil {
		return false
	}
	return o.TargetRR != nil || o.SLRulesJSON != nil || o.PartialRulesJSON != nil
}

// ResolvedTradeManagement adalah hasil akhir aturan Trade Management setelah
// menggabungkan Default Akun dengan override per Pair & Time Cycle (bila ada).
type ResolvedTradeManagement struct {
	TargetRR      *float64
	SLRules       []SLMoveRule
	PartialRules  []PartialCloseRule
	Snapshot      TradeManagementSnapshot
	CanonicalJSON string
	Hash          string
	HasOverride   bool
}

// OfficialTradeManagementPreset mendefinisikan preset bawaan resmi ILA Platform.
type OfficialTradeManagementPreset struct {
	ID           string
	Label        string
	Hint         string
	TargetRR     *float64
	SLRules      []SLMoveRule
	PartialRules []PartialCloseRule
	Snapshot     TradeManagementSnapshot
	Canonical    string
	Hash         string
}

// TradeManagementStat menyimpan agregat performa anonim satu konfigurasi Trade
// Management pada satu scope (Global, Symbol, Cycle, atau Symbol+Cycle).
type TradeManagementStat struct {
	Base
	ScopeSymbol        string    `gorm:"type:varchar(20);not null;default:'';uniqueIndex:idx_tm_stat_scope_hash,priority:1" json:"scope_symbol"`
	ScopeHtf           string    `gorm:"type:varchar(10);not null;default:'';uniqueIndex:idx_tm_stat_scope_hash,priority:2" json:"scope_htf"`
	ScopeLtf           string    `gorm:"type:varchar(10);not null;default:'';uniqueIndex:idx_tm_stat_scope_hash,priority:3" json:"scope_ltf"`
	TradeMgmtHash      string    `gorm:"column:trade_mgmt_hash;type:varchar(32);not null;uniqueIndex:idx_tm_stat_scope_hash,priority:4" json:"trade_mgmt_hash"`
	SnapshotJSON       string    `gorm:"column:snapshot_json;type:text;not null" json:"snapshot_json"`
	StyleBucket        string    `gorm:"type:varchar(20);not null;index" json:"style_bucket"`
	ActiveAccountCount int       `gorm:"not null;default:0" json:"active_account_count"`
	UniqueAccountCount int       `gorm:"not null;default:0" json:"unique_account_count"`
	TotalTrades        int       `gorm:"not null;default:0" json:"total_trades"`
	WinTrades          int       `gorm:"not null;default:0" json:"win_trades"`
	BreakevenTrades    int       `gorm:"not null;default:0" json:"breakeven_trades"`
	LossTrades         int       `gorm:"not null;default:0" json:"loss_trades"`
	WinRate            float64   `gorm:"type:numeric(5,2);not null;default:0" json:"win_rate"`
	TotalR             float64   `gorm:"type:numeric(8,2);not null;default:0" json:"total_r"`
	AvgR               float64   `gorm:"type:numeric(6,3);not null;default:0" json:"avg_r"`
	ExpectancyScore    float64   `gorm:"type:numeric(8,4);not null;default:0" json:"expectancy_score"`
	IsOfficial         bool      `gorm:"not null;default:false" json:"is_official"`
	OfficialLabel      string    `gorm:"type:varchar(60);not null;default:''" json:"official_label"`
	ComputedAt         time.Time `gorm:"not null" json:"computed_at"`
}

// TableName menetapkan nama tabel.
func (TradeManagementStat) TableName() string {
	return "trade_management_stat"
}

func round2TM(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	r := math.Round(v*100) / 100
	if r == 0 {
		return 0
	}
	return r
}

// CanonicalizeTradeManagement menormalisasi Target RR, SL Rules, dan Partial Rules
// menjadi bentuk kanonik beserta JSON dan fingerprint SHA-256 16-karakter hex.
func CanonicalizeTradeManagement(
	targetRR *float64,
	slRules []SLMoveRule,
	partialRules []PartialCloseRule,
) (TradeManagementSnapshot, string, string) {
	rr := 0.0
	if targetRR != nil && *targetRR > 0 && !math.IsNaN(*targetRR) && !math.IsInf(*targetRR, 0) {
		rr = round2TM(*targetRR)
	}

	normSL := make([]SLMoveRule, 0, len(slRules))
	for _, r := range slRules {
		tr := round2TM(r.TriggerR)
		mv := round2TM(r.MoveSLToR)
		if tr > 0 && mv >= 0 && mv < tr {
			normSL = append(normSL, SLMoveRule{TriggerR: tr, MoveSLToR: mv})
		}
	}
	sort.Slice(normSL, func(i, j int) bool {
		if normSL[i].TriggerR != normSL[j].TriggerR {
			return normSL[i].TriggerR < normSL[j].TriggerR
		}
		return normSL[i].MoveSLToR < normSL[j].MoveSLToR
	})

	normPartial := make([]PartialCloseRule, 0, len(partialRules))
	for _, r := range partialRules {
		tr := round2TM(r.TriggerR)
		if tr > 0 && r.Percent >= MinPartialClosePercent && r.Percent <= MaxPartialClosePercent {
			normPartial = append(normPartial, PartialCloseRule{TriggerR: tr, Percent: r.Percent})
		}
	}
	sort.Slice(normPartial, func(i, j int) bool {
		if normPartial[i].TriggerR != normPartial[j].TriggerR {
			return normPartial[i].TriggerR < normPartial[j].TriggerR
		}
		return normPartial[i].Percent < normPartial[j].Percent
	})

	snap := TradeManagementSnapshot{
		TargetRR:     rr,
		SLRules:      normSL,
		PartialRules: normPartial,
	}
	raw, _ := json.Marshal(snap)
	canonical := string(raw)
	sum := sha256.Sum256(raw)
	hash := hex.EncodeToString(sum[:])[:16]
	return snap, canonical, hash
}

// ParseTradeManagementSnapshot membaca kembali snapshot JSON dari kolom database.
func ParseTradeManagementSnapshot(raw string) (TradeManagementSnapshot, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return TradeManagementSnapshot{}, false
	}
	var snap TradeManagementSnapshot
	if err := json.Unmarshal([]byte(trimmed), &snap); err != nil {
		return TradeManagementSnapshot{}, false
	}
	var rrPtr *float64
	if snap.TargetRR > 0 {
		v := snap.TargetRR
		rrPtr = &v
	}
	normalized, _, _ := CanonicalizeTradeManagement(rrPtr, snap.SLRules, snap.PartialRules)
	return normalized, true
}

// ClassifyTradeManagementStyle memetakan Target RR ke kelompok gaya trading.
func ClassifyTradeManagementStyle(targetRR float64) string {
	if targetRR <= 0 || targetRR <= 2.0 {
		return TradeStyleConservative
	}
	if targetRR <= 3.5 {
		return TradeStyleBalanced
	}
	return TradeStyleRunner
}

func fmtRCompact(v float64) string {
	r := round2TM(v)
	if r == 0 {
		return "BE"
	}
	return strconv.FormatFloat(r, 'f', -1, 64) + "R"
}

// AutoLabelTradeManagement membentuk judul ringkas yang terbaca trader dari satu snapshot.
func AutoLabelTradeManagement(snap TradeManagementSnapshot) string {
	parts := make([]string, 0, 3)
	if snap.TargetRR > 0 {
		if snap.TargetRR >= 4.0 {
			parts = append(parts, fmt.Sprintf("Runner %s", fmtRCompact(snap.TargetRR)))
		} else {
			parts = append(parts, fmt.Sprintf("Target %s", fmtRCompact(snap.TargetRR)))
		}
	} else {
		parts = append(parts, "TP Sinyal")
	}

	switch len(snap.SLRules) {
	case 0:
	case 1:
		if snap.SLRules[0].MoveSLToR == 0 {
			parts = append(parts, fmt.Sprintf("BE %s", fmtRCompact(snap.SLRules[0].TriggerR)))
		} else {
			parts = append(parts, fmt.Sprintf("Trail %s", fmtRCompact(snap.SLRules[0].MoveSLToR)))
		}
	default:
		parts = append(parts, fmt.Sprintf("Trail %dx", len(snap.SLRules)))
	}

	if len(snap.PartialRules) == 1 {
		parts = append(parts, fmt.Sprintf("Partial %d%%", snap.PartialRules[0].Percent))
	} else if len(snap.PartialRules) > 1 {
		total := 0
		for _, r := range snap.PartialRules {
			total += r.Percent
		}
		parts = append(parts, fmt.Sprintf("Partial %d%% (%dx)", total, len(snap.PartialRules)))
	}

	return strings.Join(parts, " · ")
}

// OfficialTradeManagementPresets mengembalikan 3 preset resmi ILA Platform dengan
// hash kanonik yang konsisten antara backend dan frontend.
func OfficialTradeManagementPresets() []OfficialTradeManagementPreset {
	rr3 := 3.0
	rr5 := 5.0
	defs := []struct {
		id           string
		label        string
		hint         string
		targetRR     *float64
		slRules      []SLMoveRule
		partialRules []PartialCloseRule
	}{
		{
			id:           "standard-2r",
			label:        "Standard 2R",
			hint:         "TP ikuti sinyal, SL pindah ke BE saat +1R",
			targetRR:     nil,
			slRules:      []SLMoveRule{{TriggerR: 1, MoveSLToR: 0}},
			partialRules: []PartialCloseRule{},
		},
		{
			id:       "safe-runner-3r",
			label:    "Safe Runner 3R",
			hint:     "TP 3R, trail SL 2 tahap, partial 50% di +1.5R",
			targetRR: &rr3,
			slRules: []SLMoveRule{
				{TriggerR: 1, MoveSLToR: 0},
				{TriggerR: 2, MoveSLToR: 1},
			},
			partialRules: []PartialCloseRule{{TriggerR: 1.5, Percent: 50}},
		},
		{
			id:       "swing-trail-5r",
			label:    "Swing Trail 5R",
			hint:     "TP 5R, trail SL 3 tahap, partial 30% + 40%",
			targetRR: &rr5,
			slRules: []SLMoveRule{
				{TriggerR: 1, MoveSLToR: 0},
				{TriggerR: 2, MoveSLToR: 1},
				{TriggerR: 3.5, MoveSLToR: 2},
			},
			partialRules: []PartialCloseRule{
				{TriggerR: 1.5, Percent: 30},
				{TriggerR: 3, Percent: 40},
			},
		},
	}

	out := make([]OfficialTradeManagementPreset, 0, len(defs))
	for _, d := range defs {
		snap, canonical, hash := CanonicalizeTradeManagement(d.targetRR, d.slRules, d.partialRules)
		out = append(out, OfficialTradeManagementPreset{
			ID:           d.id,
			Label:        d.label,
			Hint:         d.hint,
			TargetRR:     d.targetRR,
			SLRules:      snap.SLRules,
			PartialRules: snap.PartialRules,
			Snapshot:     snap,
			Canonical:    canonical,
			Hash:         hash,
		})
	}
	return out
}

// FindOfficialPresetByHash mencari preset resmi ILA berdasarkan hash kanoniknya.
func FindOfficialPresetByHash(hash string) (OfficialTradeManagementPreset, bool) {
	for _, p := range OfficialTradeManagementPresets() {
		if p.Hash == hash {
			return p, true
		}
	}
	return OfficialTradeManagementPreset{}, false
}

// ResolveAccountTradeManagement menentukan konfigurasi efektif satu posisi dengan
// menggabungkan Default Akun dan override per Pair & Time Cycle bila aktif.
func ResolveAccountTradeManagement(account *BrokerAccount, override *TradeManagementOverride) ResolvedTradeManagement {
	var targetRR *float64
	var slRules []SLMoveRule
	var partialRules []PartialCloseRule

	if account != nil {
		if rr := account.EffectiveTargetRR(); rr > 0 {
			v := rr
			targetRR = &v
		}
		slRules = account.EffectiveSLRules()
		partialRules = account.EffectivePartialRules()
	}

	hasOverride := override != nil && override.HasOverride()
	if hasOverride {
		if override.TargetRR != nil {
			if *override.TargetRR <= 0 {
				targetRR = nil
			} else {
				v := round2TM(*override.TargetRR)
				targetRR = &v
			}
		}
		if override.SLRulesJSON != nil {
			slRules = parseSLRulesJSON(*override.SLRulesJSON)
		}
		if override.PartialRulesJSON != nil {
			partialRules = parsePartialRulesJSON(*override.PartialRulesJSON)
		}
	}

	snap, canonical, hash := CanonicalizeTradeManagement(targetRR, slRules, partialRules)
	var effectiveRRPtr *float64
	if snap.TargetRR > 0 {
		v := snap.TargetRR
		effectiveRRPtr = &v
	}
	return ResolvedTradeManagement{
		TargetRR:      effectiveRRPtr,
		SLRules:       snap.SLRules,
		PartialRules:  snap.PartialRules,
		Snapshot:      snap,
		CanonicalJSON: canonical,
		Hash:          hash,
		HasOverride:   hasOverride,
	}
}

func parseSLRulesJSON(raw string) []SLMoveRule {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "[]" {
		return []SLMoveRule{}
	}
	var parsed []SLMoveRule
	if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
		return []SLMoveRule{}
	}
	out := make([]SLMoveRule, 0, len(parsed))
	for _, r := range parsed {
		tr := round2TM(r.TriggerR)
		mv := round2TM(r.MoveSLToR)
		if tr > 0 && mv >= 0 && mv < tr {
			out = append(out, SLMoveRule{TriggerR: tr, MoveSLToR: mv})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].TriggerR < out[j].TriggerR })
	return out
}

func parsePartialRulesJSON(raw string) []PartialCloseRule {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "[]" {
		return []PartialCloseRule{}
	}
	var parsed []PartialCloseRule
	if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
		return []PartialCloseRule{}
	}
	out := make([]PartialCloseRule, 0, len(parsed))
	for _, r := range parsed {
		tr := round2TM(r.TriggerR)
		if tr > 0 && r.Percent >= MinPartialClosePercent && r.Percent <= MaxPartialClosePercent {
			out = append(out, PartialCloseRule{TriggerR: tr, Percent: r.Percent})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].TriggerR < out[j].TriggerR })
	return out
}
