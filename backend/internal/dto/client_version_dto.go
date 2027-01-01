package dto

import "time"

// AdminClientVersionQuery menyaring daftar versi klien (Desktop, MT5 EA, Android).
type AdminClientVersionQuery struct {
	Pagination PaginationQuery
	ClientType string // "" | "desktop" | "mt5_ea" | "mt4_ea" | "android"
	Status     string // "" | "outdated" | "up_to_date"
	OnlineOnly bool
	Search     string
}

// ClientVersionLatest merangkum versi rilis terbaru dari manifest.json.
type ClientVersionLatest struct {
	DesktopWin string `json:"desktop_win"`
	MT5EA      string `json:"mt5_ea"`
	MT4EA      string `json:"mt4_ea,omitempty"`
	AndroidAPK string `json:"android_apk"`
}

// ClientVersionTypeSummary merangkum total klien per tipe sebelum filter pencarian.
type ClientVersionTypeSummary struct {
	ClientType    string `json:"client_type"`
	LatestVersion string `json:"latest_version"`
	Total         int    `json:"total"`
	UpToDate      int    `json:"up_to_date"`
	Outdated      int    `json:"outdated"`
	Online        int    `json:"online"`
}

// AdminClientVersionItem merepresentasikan satu instalasi klien milik pengguna
// (baik dari sesi konektor broker maupun sesi WebView aplikasi Android).
type AdminClientVersionItem struct {
	Source         string     `json:"source"` // "connector" | "mobile_session"
	ClientType     string     `json:"client_type"`
	UserID         string     `json:"user_id"`
	UserEmail      string     `json:"user_email"`
	UserName       string     `json:"user_name"`
	AccountID      string     `json:"account_id,omitempty"`
	AccountLabel   string     `json:"account_label,omitempty"`
	BrokerServer   string     `json:"broker_server,omitempty"`
	DeviceName     string     `json:"device_name,omitempty"`
	CurrentVersion string     `json:"current_version"`
	LatestVersion  string     `json:"latest_version,omitempty"`
	Outdated       bool       `json:"outdated"`
	ManagedVPS     bool       `json:"managed_vps,omitempty"`
	Online         bool       `json:"online"`
	LastSeenAt     *time.Time `json:"last_seen_at,omitempty"`
}

// AdminClientVersionsResponse adalah payload utama GET /api/v1/admin/system/client-versions.
type AdminClientVersionsResponse struct {
	Latest        ClientVersionLatest        `json:"latest"`
	Summary       []ClientVersionTypeSummary `json:"summary"`
	TotalClients  int                        `json:"total_clients"`
	TotalOutdated int                        `json:"total_outdated"`
	TotalUpToDate int                        `json:"total_up_to_date"`
	TotalOnline   int                        `json:"total_online"`
	Items         []AdminClientVersionItem   `json:"items"`
}
