package model

import (
	"strings"
	"time"
)

// SignalSetupILA2 menyimpan struktur lengkap alur entry khusus strategi ILA 2.0
// (HTF C2/C3 pada ERL/IRL -> LTF ERL & CISD Model 1/2/3 -> Entry & Outcome).
//
// Tabel ini berdiri sendiri dan terpisah total dari ILA 3.0 agar schema dan
// kebutuhan statistik/data mining tiap strategi tidak pernah saling bertabrakan.
type SignalSetupILA2 struct {
	Base
	SignalID      string `gorm:"type:varchar(64);uniqueIndex;not null" json:"signal_id"`
	Symbol        string `gorm:"type:varchar(20);index;not null" json:"symbol"`
	FeedSource    string `gorm:"type:varchar(30);not null;default:''" json:"feed_source"`
	EngineVersion string `gorm:"type:varchar(40);not null;default:''" json:"engine_version"`
	Htf           string `gorm:"type:varchar(10);index;not null;default:''" json:"htf"`
	Ltf           string `gorm:"type:varchar(10);index;not null;default:''" json:"ltf"`
	CycleName     string `gorm:"type:varchar(32);index;not null;default:''" json:"cycle_name"`
	Direction     string `gorm:"type:varchar(10);index;not null;default:''" json:"direction"`

	// Dimensi HTF (Key Level ERL/IRL & C2 Closure).
	HtfKeyLevelType    string     `gorm:"type:varchar(10);index;not null;default:''" json:"htf_key_level_type"`
	HtfKeyLevelSubtype string     `gorm:"type:varchar(20);index;not null;default:''" json:"htf_key_level_subtype"`
	HtfKeyLevelPrice   float64    `gorm:"not null;default:0" json:"htf_key_level_price"`
	HtfFvgTop          float64    `gorm:"not null;default:0" json:"htf_fvg_top"`
	HtfFvgBottom       float64    `gorm:"not null;default:0" json:"htf_fvg_bottom"`
	HtfC2Time          *time.Time `gorm:"index" json:"htf_c2_time,omitempty"`
	HtfSwitchedToERL   bool       `gorm:"not null;default:false" json:"htf_switched_to_erl"`
	HtfDetails         string     `gorm:"type:text;not null;default:''" json:"htf_details"`
	HtfRawJSON         string     `gorm:"type:text;not null;default:''" json:"-"`

	// Dimensi LTF (ERL LTF & CISD Model 1/2/3).
	CisdModel     string     `gorm:"type:varchar(16);index;not null;default:''" json:"cisd_model"`
	CisdDirection string     `gorm:"type:varchar(10);not null;default:''" json:"cisd_direction"`
	CisdLevel     float64    `gorm:"not null;default:0" json:"cisd_level"`
	CisdExtremeSL float64    `gorm:"not null;default:0" json:"cisd_extreme_sl"`
	LtfErlType    string     `gorm:"type:varchar(20);not null;default:''" json:"ltf_erl_type"`
	LtfErlPrice   float64    `gorm:"not null;default:0" json:"ltf_erl_price"`
	LtfErlStatus  string     `gorm:"type:varchar(24);index;not null;default:''" json:"ltf_erl_status"`
	CisdBreakTime *time.Time `gorm:"index" json:"cisd_break_time,omitempty"`
	CisdDetails   string     `gorm:"type:text;not null;default:''" json:"cisd_details"`
	CisdRawJSON   string     `gorm:"type:text;not null;default:''" json:"-"`

	// Parameter Entry & Hasil Evaluasi.
	EntryPrice    float64    `gorm:"not null;default:0" json:"entry_price"`
	StopLoss      float64    `gorm:"not null;default:0" json:"stop_loss"`
	TakeProfit    float64    `gorm:"not null;default:0" json:"take_profit"`
	RiskReward    float64    `gorm:"not null;default:0" json:"risk_reward"`
	EntryAt       time.Time  `gorm:"index" json:"entry_at"`
	OutcomeStatus string     `gorm:"type:varchar(16);index;not null;default:''" json:"outcome_status"`
	OutcomeR      float64    `gorm:"not null;default:0" json:"outcome_r"`
	OutcomePrice  float64    `gorm:"not null;default:0" json:"outcome_price"`
	OutcomeAt     *time.Time `gorm:"index" json:"outcome_at,omitempty"`
}

func (SignalSetupILA2) TableName() string {
	return "signal_setup_ila2"
}

// SignalSetupILA3 menyimpan struktur lengkap alur entry khusus strategi ILA 3.0
// (HTF Key Level -> Quarterly Theory / SSMT -> LTF CISD -> Targets & Outcome).
//
// Tabel ini terpisah total dari ILA 2.0 dan menyertakan ExtraJSON agar
// pengembangan ILA 3.0 ke depan bisa menambah metadata tanpa mengganggu ILA 2.0.
type SignalSetupILA3 struct {
	Base
	SignalID      string `gorm:"type:varchar(64);uniqueIndex;not null" json:"signal_id"`
	Symbol        string `gorm:"type:varchar(20);index;not null" json:"symbol"`
	FeedSource    string `gorm:"type:varchar(30);not null;default:''" json:"feed_source"`
	EngineVersion string `gorm:"type:varchar(40);not null;default:''" json:"engine_version"`
	Htf           string `gorm:"type:varchar(10);index;not null;default:''" json:"htf"`
	Ltf           string `gorm:"type:varchar(10);index;not null;default:''" json:"ltf"`
	CycleName     string `gorm:"type:varchar(32);index;not null;default:''" json:"cycle_name"`
	Direction     string `gorm:"type:varchar(10);index;not null;default:''" json:"direction"`
	SetupType     string `gorm:"type:varchar(32);index;not null;default:''" json:"setup_type"`
	SequenceState string `gorm:"type:varchar(48);not null;default:''" json:"sequence_state"`

	// Dimensi HTF, Quarterly, & SSMT.
	HtfKeyLevelType    string  `gorm:"type:varchar(10);index;not null;default:''" json:"htf_key_level_type"`
	HtfKeyLevelSubtype string  `gorm:"type:varchar(20);index;not null;default:''" json:"htf_key_level_subtype"`
	HtfKeyLevelPrice   float64 `gorm:"not null;default:0" json:"htf_key_level_price"`
	HtfFvgTop          float64 `gorm:"not null;default:0" json:"htf_fvg_top"`
	HtfFvgBottom       float64 `gorm:"not null;default:0" json:"htf_fvg_bottom"`
	QuarterInfo        string  `gorm:"type:varchar(255);not null;default:''" json:"quarter_info"`
	SSMTResult         string  `gorm:"type:varchar(255);not null;default:''" json:"ssmt_result"`
	SSMTConfirmed      bool    `gorm:"not null;default:false" json:"ssmt_confirmed"`
	HtfDetails         string  `gorm:"type:text;not null;default:''" json:"htf_details"`
	HtfRawJSON         string  `gorm:"type:text;not null;default:''" json:"-"`

	// Dimensi LTF (CISD).
	CisdModel     string     `gorm:"type:varchar(16);index;not null;default:''" json:"cisd_model"`
	CisdDirection string     `gorm:"type:varchar(10);not null;default:''" json:"cisd_direction"`
	CisdLevel     float64    `gorm:"not null;default:0" json:"cisd_level"`
	CisdExtremeSL float64    `gorm:"not null;default:0" json:"cisd_extreme_sl"`
	CisdBreakTime *time.Time `gorm:"index" json:"cisd_break_time,omitempty"`
	CisdDetails   string     `gorm:"type:text;not null;default:''" json:"cisd_details"`
	CisdRawJSON   string     `gorm:"type:text;not null;default:''" json:"-"`

	// Target & Hasil Evaluasi.
	EntryPrice     float64    `gorm:"not null;default:0" json:"entry_price"`
	StopLoss       float64    `gorm:"not null;default:0" json:"stop_loss"`
	TakeProfit     float64    `gorm:"not null;default:0" json:"take_profit"`
	CriticalZoneTP float64    `gorm:"not null;default:0" json:"critical_zone_tp"`
	FinalZoneTP    float64    `gorm:"not null;default:0" json:"final_zone_tp"`
	RiskReward     float64    `gorm:"not null;default:0" json:"risk_reward"`
	EntryAt        time.Time  `gorm:"index" json:"entry_at"`
	OutcomeStatus  string     `gorm:"type:varchar(16);index;not null;default:''" json:"outcome_status"`
	OutcomeR       float64    `gorm:"not null;default:0" json:"outcome_r"`
	OutcomePrice   float64    `gorm:"not null;default:0" json:"outcome_price"`
	OutcomeAt      *time.Time `gorm:"index" json:"outcome_at,omitempty"`
	ExtraJSON      string     `gorm:"type:text;not null;default:''" json:"extra_json,omitempty"`
}

func (SignalSetupILA3) TableName() string {
	return "signal_setup_ila3"
}

// ResolveCycleName memetakan pasangan HTF/LTF ke nama cycle baku.
func ResolveCycleName(htf, ltf string) string {
	h := canonSetupTF(htf)
	l := canonSetupTF(ltf)
	switch {
	case h == "W" && l == "H4":
		return "Monthly Cycle"
	case h == "D" && l == "H1":
		return "Weekly Cycle"
	case h == "H4" && l == "M15":
		return "Daily Cycle"
	case h == "H1" && l == "M5":
		return "90M Cycle"
	case h == "M15" && l == "M1":
		return "Micro Cycle"
	case h != "" && l != "":
		return h + " / " + l
	default:
		return ""
	}
}

func canonSetupTF(tf string) string {
	n := strings.ToUpper(strings.TrimSpace(tf))
	n = strings.NewReplacer(" ", "", "-", "", "_", "").Replace(n)
	switch n {
	case "W", "W1", "1W":
		return "W"
	case "D", "D1", "1D":
		return "D"
	case "H4", "4H":
		return "H4"
	case "H1", "1H":
		return "H1"
	case "M15", "15M":
		return "M15"
	case "M5", "5M":
		return "M5"
	case "M1", "1M":
		return "M1"
	default:
		return n
	}
}
