package discord

import (
	"encoding/json"
	"fmt"
	"net/url"
	"sort"
	"strings"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/timezone"
)

const (
	// SettingKeyConfig adalah kunci JSON konfigurasi Discord di tabel system_setting.
	SettingKeyConfig = "DISCORD_SIGNAL_CONFIG"
	// SettingKeyLastRecapDate mencatat tanggal WIB (YYYY-MM-DD) terakhir rekap terkirim.
	SettingKeyLastRecapDate = "DISCORD_LAST_RECAP_DATE"
	// SettingKeyAISessionState menyimpan snapshot jendela sesi kuota ILA AI agar tahan restart runner.
	SettingKeyAISessionState = "DISCORD_AI_SESSION_STATE"

	// webhookSealOwner mengikat ciphertext webhook URL ke konteks fitur ini.
	webhookSealOwner = "system:discord_signal_webhook"

	MaxDailySignalsCap = 50

	DefaultAIWindowHours     = 5
	MinAIWindowHours         = 1
	MaxAIWindowHours         = 24
	DefaultAIWindowLimit     = 200
	MinAIWindowLimit         = 10
	MaxAIWindowLimit         = 2000
	DefaultAIUserWindowLimit = 15
	MaxAIUserWindowLimit     = 500
	DefaultAIUserCooldownSec = 20
	MinAIUserCooldownSec     = 5
	MaxAIUserCooldownSec     = 300
)

// WIBLocation memakai offset tetap UTC+7 agar tidak bergantung tzdata OS.
var WIBLocation = time.FixedZone("WIB", 7*3600)

// CycleOption mendeskripsikan satu pilihan cycle HTF/LTF untuk panel admin.
type CycleOption struct {
	Key   string `json:"key"`
	Label string `json:"label"`
}

// KnownCycles memuat daftar cycle aktif yang dikenali ILA 2.0 dan ILA 3.0.
var KnownCycles = []CycleOption{
	{Key: "H4/M15", Label: "Daily Cycle (H4 / M15)"},
	{Key: "H1/M5", Label: "90M Cycle (H1 / M5)"},
	{Key: "M15/M1", Label: "Micro Cycle (M15 / M1)"},
	{Key: "D/H1", Label: "Weekly Cycle (D / H1)"},
	{Key: "W/H4", Label: "Monthly Cycle (W / H4)"},
}

// StringSealer mengenkripsi/membuka rahasia dengan cryptox.Sealer.
type StringSealer interface {
	SealString(plaintext, ownerID string) (string, error)
	OpenString(encoded, ownerID string) (string, error)
}

// SignalConfig adalah pengaturan broadcast sinyal ke Discord yang dikelola admin.
type SignalConfig struct {
	Enabled             bool           `json:"enabled"`
	WebhookURLEnc       string         `json:"webhook_url_enc,omitempty"`
	MaxDailySignals     int            `json:"max_daily_signals"`
	Symbols             []string       `json:"symbols"`
	Strategies          []string       `json:"strategies"`
	Cycles              []string       `json:"cycles"`
	CycleLimits         map[string]int `json:"cycle_limits,omitempty"`
	FeedSources         []string       `json:"feed_sources"`
	OutcomeAlertEnabled bool           `json:"outcome_alert_enabled"`
	RecapEnabled        bool           `json:"recap_enabled"`
	RecapHourWIB        int            `json:"recap_hour_wib"`
	AIWindowHours       int               `json:"ai_window_hours"`
	AIWindowLimit       int               `json:"ai_window_limit"`
	AIUserWindowLimit   int               `json:"ai_user_window_limit"`
	AIUserCooldownSec   int               `json:"ai_user_cooldown_sec"`
	RoleSyncEnabled     bool              `json:"role_sync_enabled"`
	TierRoleIDs         map[string]string `json:"tier_role_ids,omitempty"`
}

// AIQuotaStatus merepresentasikan status pemakaian kuota sesi ILA AI Discord secara real-time.
type AIQuotaStatus struct {
	BotActive        bool   `json:"bot_active"`
	WindowActive     bool   `json:"window_active"`
	WindowHours      int    `json:"window_hours"`
	WindowLimit      int    `json:"window_limit"`
	WindowUsed       int    `json:"window_used"`
	WindowRemaining  int    `json:"window_remaining"`
	UserWindowLimit  int    `json:"user_window_limit"`
	UserCooldownSec  int    `json:"user_cooldown_sec"`
	ActiveUsers      int    `json:"active_users"`
	WindowStartedAt  string `json:"window_started_at,omitempty"`
	WindowEndsAt     string `json:"window_ends_at,omitempty"`
	WindowEndsWIB    string `json:"window_ends_wib,omitempty"`
	RemainingSeconds int64  `json:"remaining_seconds"`
}

// AISessionChannelState menyimpan state satu channel aktif untuk persistensi lintas restart runner.
type AISessionChannelState struct {
	StartedAt string         `json:"started_at"`
	EndsAt    string         `json:"ends_at"`
	Used      int            `json:"used"`
	UserUsed  map[string]int `json:"user_used,omitempty"`
}

// AISessionStateSnapshot adalah format JSON yang disimpan pada system_setting DISCORD_AI_SESSION_STATE.
type AISessionStateSnapshot struct {
	Channels map[string]AISessionChannelState `json:"channels"`
}

// DefaultConfig mengembalikan nilai bawaan yang aman (nonaktif, fokus XAUUSD).
func DefaultConfig() SignalConfig {
	return SignalConfig{
		Enabled:             false,
		MaxDailySignals:     3,
		Symbols:             []string{"XAUUSD"},
		Strategies:          []string{},
		Cycles:              []string{},
		CycleLimits:         map[string]int{},
		FeedSources:         []string{},
		OutcomeAlertEnabled: false,
		RecapEnabled:        true,
		RecapHourWIB:        6,
		AIWindowHours:       DefaultAIWindowHours,
		AIWindowLimit:       DefaultAIWindowLimit,
		AIUserWindowLimit:   DefaultAIUserWindowLimit,
		AIUserCooldownSec:   DefaultAIUserCooldownSec,
		RoleSyncEnabled:     false,
		TierRoleIDs:         map[string]string{},
	}
}

// ParseConfig mengurai JSON dari system_setting menjadi SignalConfig yang ter-normalisasi.
func ParseConfig(raw string) SignalConfig {
	cfg := DefaultConfig()
	if strings.TrimSpace(raw) == "" {
		return cfg
	}
	if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
		return DefaultConfig()
	}
	cfg.Normalize()
	return cfg
}

// Normalize merapikan seluruh array filter dan batas angka.
func (c *SignalConfig) Normalize() {
	if c.MaxDailySignals < 0 {
		c.MaxDailySignals = 0
	}
	if c.MaxDailySignals > MaxDailySignalsCap {
		c.MaxDailySignals = MaxDailySignalsCap
	}
	if c.RecapHourWIB < 0 || c.RecapHourWIB > 23 {
		c.RecapHourWIB = 6
	}
	if c.AIWindowHours <= 0 {
		c.AIWindowHours = DefaultAIWindowHours
	} else if c.AIWindowHours < MinAIWindowHours {
		c.AIWindowHours = MinAIWindowHours
	} else if c.AIWindowHours > MaxAIWindowHours {
		c.AIWindowHours = MaxAIWindowHours
	}
	if c.AIWindowLimit <= 0 {
		c.AIWindowLimit = DefaultAIWindowLimit
	} else if c.AIWindowLimit < MinAIWindowLimit {
		c.AIWindowLimit = MinAIWindowLimit
	} else if c.AIWindowLimit > MaxAIWindowLimit {
		c.AIWindowLimit = MaxAIWindowLimit
	}
	if c.AIUserWindowLimit < 0 {
		c.AIUserWindowLimit = 0
	} else if c.AIUserWindowLimit > MaxAIUserWindowLimit {
		c.AIUserWindowLimit = MaxAIUserWindowLimit
	}
	if c.AIUserCooldownSec <= 0 {
		c.AIUserCooldownSec = DefaultAIUserCooldownSec
	} else if c.AIUserCooldownSec < MinAIUserCooldownSec {
		c.AIUserCooldownSec = MinAIUserCooldownSec
	} else if c.AIUserCooldownSec > MaxAIUserCooldownSec {
		c.AIUserCooldownSec = MaxAIUserCooldownSec
	}
	c.Symbols = normalizeUniqueUpper(c.Symbols)
	c.Strategies = normalizeUniqueLower(c.Strategies)
	c.FeedSources = normalizeUniqueUpper(c.FeedSources)
	c.Cycles = normalizeCycles(c.Cycles)
	c.CycleLimits = normalizeCycleLimits(c.CycleLimits)
	c.TierRoleIDs = NormalizeTierRoleIDs(c.TierRoleIDs)
}

// CanonicalTierRoleKey memetakan kode tier web (termasuk varian plus_3/5/10, ultimate, dan early_access)
// ke kunci role Discord baku: "early_access", "basic", "plus", "pioneer", atau "" untuk non-berbayar.
func CanonicalTierRoleKey(tier string) string {
	switch strings.ToLower(strings.TrimSpace(tier)) {
	case "early_access", "early-access", "pre_register", "preregister":
		return "early_access"
	case "pioneer":
		return "pioneer"
	case "plus", "plus_3", "plus_5", "plus_10", "ultimate":
		return "plus"
	case "basic":
		return "basic"
	default:
		return ""
	}
}

// IsValidSnowflake memeriksa apakah ID Discord berupa angka snowflake 17-22 digit.
func IsValidSnowflake(raw string) bool {
	s := strings.TrimSpace(raw)
	if len(s) < 17 || len(s) > 22 {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

// NormalizeTierRoleIDs merapikan peta role ID khusus kunci yang valid (early_access, basic, plus, pioneer).
func NormalizeTierRoleIDs(in map[string]string) map[string]string {
	out := map[string]string{}
	for k, v := range in {
		key := CanonicalTierRoleKey(k)
		if key == "" {
			continue
		}
		id := strings.TrimSpace(v)
		if IsValidSnowflake(id) {
			out[key] = id
		}
	}
	return out
}

// LimitForCycle mengembalikan kuota harian khusus untuk pasangan HTF/LTF,
// atau 0 bila cycle tersebut tidak punya batas per-cycle sendiri.
func (c SignalConfig) LimitForCycle(htf, ltf string) int {
	if len(c.CycleLimits) == 0 {
		return 0
	}
	key := CanonicalCycle(htf, ltf)
	if key == "" {
		return 0
	}
	return c.CycleLimits[key]
}

// SealWebhook mengenkripsi webhook URL bila sealer tersedia.
func SealWebhook(sealer StringSealer, rawURL string) (string, error) {
	u := strings.TrimSpace(rawURL)
	if u == "" {
		return "", nil
	}
	if sealer == nil {
		return "plain:" + u, nil
	}
	enc, err := sealer.SealString(u, webhookSealOwner)
	if err != nil {
		return "", fmt.Errorf("mengenkripsi webhook discord: %w", err)
	}
	return "enc:" + enc, nil
}

// OpenWebhook membuka webhook URL yang tersimpan.
func OpenWebhook(sealer StringSealer, stored string) (string, error) {
	s := strings.TrimSpace(stored)
	if s == "" {
		return "", nil
	}
	if strings.HasPrefix(s, "plain:") {
		return strings.TrimPrefix(s, "plain:"), nil
	}
	if strings.HasPrefix(s, "enc:") {
		if sealer == nil {
			return "", fmt.Errorf("sealer tidak tersedia untuk membuka webhook")
		}
		return sealer.OpenString(strings.TrimPrefix(s, "enc:"), webhookSealOwner)
	}
	return s, nil
}

// ValidateWebhookURL memastikan URL benar-benar endpoint webhook Discord HTTPS (anti-SSRF).
func ValidateWebhookURL(raw string) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return fmt.Errorf("format URL webhook Discord tidak valid")
	}
	if u.Scheme != "https" {
		return fmt.Errorf("URL webhook Discord wajib memakai https")
	}
	host := strings.ToLower(u.Hostname())
	allowedHost := host == "discord.com" || host == "discordapp.com" ||
		host == "ptb.discord.com" || host == "canary.discord.com"
	if !allowedHost {
		return fmt.Errorf("host webhook harus berasal dari discord.com")
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	validPath := (len(parts) == 4 && parts[0] == "api" && parts[1] == "webhooks" && parts[2] != "" && parts[3] != "") ||
		(len(parts) == 5 && parts[0] == "api" && strings.HasPrefix(parts[1], "v") && parts[2] == "webhooks" && parts[3] != "" && parts[4] != "")
	if !validPath {
		return fmt.Errorf("path webhook Discord tidak lengkap")
	}
	return nil
}

// MaskWebhookURL menyamarkan token webhook agar aman ditampilkan di panel admin.
func MaskWebhookURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "••••••••"
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) < 4 {
		return "••••••••"
	}
	token := parts[len(parts)-1]
	masked := "••••"
	if len(token) > 6 {
		masked = token[:3] + "••••" + token[len(token)-4:]
	}
	parts[len(parts)-1] = masked
	return fmt.Sprintf("%s://%s/%s", u.Scheme, u.Host, strings.Join(parts, "/"))
}

// CanonicalTF menyamakan variasi penulisan timeframe (4H->H4, 15M->M15, dst.).
func CanonicalTF(tf string) string {
	n := strings.ToUpper(strings.TrimSpace(tf))
	n = strings.NewReplacer(" ", "", "-", "", "_", "").Replace(n)
	switch n {
	case "D", "D1", "1D":
		return "D"
	case "W", "W1", "1W":
		return "W"
	case "MN", "MN1", "1MTH", "1MO":
		return "MN"
	case "Q", "Q1":
		return "Q"
	case "4H", "H4":
		return "H4"
	case "1H", "H1":
		return "H1"
	case "15M", "M15":
		return "M15"
	case "5M", "M5":
		return "M5"
	case "1M", "M1":
		return "M1"
	default:
		return n
	}
}

// CanonicalCycle membentuk pasangan HTF/LTF yang seragam, mis. "H4/M15".
func CanonicalCycle(htf, ltf string) string {
	h := CanonicalTF(htf)
	l := CanonicalTF(ltf)
	if h == "" && l == "" {
		return ""
	}
	if l == "" {
		return h
	}
	if h == "" {
		return l
	}
	return h + "/" + l
}

// CycleDisplayName mengembalikan label ringkas untuk embed Discord.
func CycleDisplayName(strategy, htf, ltf string) string {
	c := CanonicalCycle(htf, ltf)
	if c == "" {
		return ""
	}
	strat := strings.ToLower(strings.TrimSpace(strategy))
	switch strat {
	case "ila-2.0":
		switch c {
		case "H4/M15":
			return "Daily Cycle (H4 → M15)"
		case "H1/M5":
			return "90M Cycle (H1 → M5)"
		case "M15/M1":
			return "Micro Cycle (M15 → M1)"
		case "D/H1":
			return "Weekly Cycle (D → H1)"
		case "W/H4":
			return "Monthly Cycle (W → H4)"
		}
	case "ila-3.0":
		switch c {
		case "Q/W":
			return "Yearly Cycle (Q → W)"
		case "MN/D":
			return "Quarterly Cycle (MN → D)"
		case "W/H4":
			return "Monthly Cycle (W → H4)"
		case "D/H1":
			return "Weekly Cycle (D → H1)"
		case "H4/M15":
			return "Daily Cycle (H4 → M15)"
		case "H1/M5":
			return "90M Cycle (H1 → M5)"
		case "M15/M1":
			return "Micro Cycle (M15 → M1)"
		}
	}
	return strings.Replace(c, "/", " → ", 1)
}

// MatchesSignal mengevaluasi apakah sinyal lolos filter pair, strategi, cycle, dan feed.
func (c SignalConfig) MatchesSignal(sig *model.Signal) bool {
	if sig == nil || !c.Enabled {
		return false
	}
	if len(c.Symbols) > 0 && !containsFold(c.Symbols, strings.ToUpper(strings.TrimSpace(sig.Symbol))) {
		return false
	}
	if len(c.Strategies) > 0 && !containsFold(c.Strategies, strings.ToLower(strings.TrimSpace(sig.StrategyVersion))) {
		return false
	}
	if len(c.Cycles) > 0 {
		cyc := CanonicalCycle(sig.Htf, sig.Ltf)
		if cyc == "" || !containsFold(c.Cycles, cyc) {
			return false
		}
	}
	if len(c.FeedSources) > 0 && !containsFold(c.FeedSources, strings.ToUpper(strings.TrimSpace(sig.FeedSource))) {
		return false
	}
	return true
}

// WIBDateKey mengembalikan tanggal WIB format YYYY-MM-DD.
func WIBDateKey(t time.Time) string {
	return t.In(WIBLocation).Format("2006-01-02")
}

// TradingDateKey mengembalikan kunci hari trading (YYYY-MM-DD) dengan batas
// reset 18:00 America/New_York (auto-DST), selaras dengan Daily Cycle ILA.
func TradingDateKey(t time.Time) string {
	return timezone.TradingDayKey(t)
}

// RecapTargetDate menentukan tanggal yang direkap sesuai jam kirim WIB:
// jam 00..11 merekap hari kemarin (setelah NY close); jam 12..23 merekap hari ini.
func RecapTargetDate(now time.Time, recapHourWIB int) string {
	wib := now.In(WIBLocation)
	if recapHourWIB < 12 {
		return wib.AddDate(0, 0, -1).Format("2006-01-02")
	}
	return wib.Format("2006-01-02")
}

func containsFold(list []string, target string) bool {
	for _, item := range list {
		if strings.EqualFold(item, target) {
			return true
		}
	}
	return false
}

func normalizeUniqueUpper(in []string) []string {
	seen := make(map[string]struct{}, len(in))
	out := make([]string, 0, len(in))
	for _, raw := range in {
		v := strings.ToUpper(strings.TrimSpace(raw))
		if v == "" {
			continue
		}
		if _, ok := seen[v]; ok {
			continue
		}
		seen[v] = struct{}{}
		out = append(out, v)
	}
	sort.Strings(out)
	return out
}

func normalizeUniqueLower(in []string) []string {
	seen := make(map[string]struct{}, len(in))
	out := make([]string, 0, len(in))
	for _, raw := range in {
		v := strings.ToLower(strings.TrimSpace(raw))
		if v == "" {
			continue
		}
		if _, ok := seen[v]; ok {
			continue
		}
		seen[v] = struct{}{}
		out = append(out, v)
	}
	sort.Strings(out)
	return out
}

func normalizeCycles(in []string) []string {
	seen := make(map[string]struct{}, len(in))
	out := make([]string, 0, len(in))
	for _, raw := range in {
		parts := strings.Split(strings.TrimSpace(raw), "/")
		if len(parts) != 2 {
			continue
		}
		cyc := CanonicalCycle(parts[0], parts[1])
		if cyc == "" {
			continue
		}
		if _, ok := seen[cyc]; ok {
			continue
		}
		seen[cyc] = struct{}{}
		out = append(out, cyc)
	}
	sort.Strings(out)
	return out
}

func normalizeCycleLimits(in map[string]int) map[string]int {
	out := make(map[string]int)
	for rawKey, lim := range in {
		if lim <= 0 {
			continue
		}
		if lim > MaxDailySignalsCap {
			lim = MaxDailySignalsCap
		}
		parts := strings.Split(strings.TrimSpace(rawKey), "/")
		if len(parts) != 2 {
			continue
		}
		key := CanonicalCycle(parts[0], parts[1])
		if key == "" {
			continue
		}
		out[key] = lim
	}
	return out
}
