package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/google/uuid"
)

// AccountConfig menyimpan konfigurasi 1 akun broker di perangkat lokal user.
type AccountConfig struct {
	ID             string `json:"id"`
	Label          string `json:"label"`
	BrokerType     string `json:"broker_type"` // "matchtrader" | "ctrader"
	ConnectorToken string `json:"connector_token"`
	Enabled        bool   `json:"enabled"`

	// Match-Trader
	MatchTraderToken   string `json:"matchtrader_token,omitempty"`
	MatchTraderBaseURL string `json:"matchtrader_base_url,omitempty"`

	// cTrader (mendukung BYO Client ID/Secret untuk isolasi penuh prop firm)
	CTraderAccountID    string `json:"ctrader_account_id,omitempty"`
	CTraderAccessToken  string `json:"ctrader_access_token,omitempty"`
	CTraderRefreshToken string `json:"ctrader_refresh_token,omitempty"`
	CTraderLive         bool   `json:"ctrader_live,omitempty"`
	CTraderClientID     string `json:"ctrader_client_id,omitempty"`
	CTraderClientSecret string `json:"ctrader_client_secret,omitempty"`
}

// NotificationPrefs menyimpan preferensi notifikasi native lokal di perangkat.
type NotificationPrefs struct {
	Enabled    bool `json:"enabled"`
	Signals    bool `json:"signals"`
	Positions  bool `json:"positions"`
	Connection bool `json:"connection"`
	Sound      bool `json:"sound"`
}

// DefaultNotificationPrefs mengembalikan pengaturan notifikasi bawaan (semua aktif).
func DefaultNotificationPrefs() NotificationPrefs {
	return NotificationPrefs{
		Enabled:    true,
		Signals:    true,
		Positions:  true,
		Connection: true,
		Sound:      true,
	}
}

// MT5AutoLaunchEntry menyimpan jalur instalasi MetaTrader (MT5/MT4) lokal per akun agar Desktop
// dapat membuka terminal secara otomatis (minimized) saat aplikasi menyala.
type MT5AutoLaunchEntry struct {
	AccountID  string `json:"account_id"`
	Platform   string `json:"platform,omitempty"` // "mt5" (default) | "mt4"
	InstallDir string `json:"install_dir"`
	DataDir    string `json:"data_dir"`
	Portable   bool   `json:"portable,omitempty"`
	Enabled    bool   `json:"enabled"`
}

// VaultData adalah isi utuh brankas lokal terenkripsi.
type VaultData struct {
	ServerURL            string               `json:"server_url"`
	DeviceID             string               `json:"device_id"`
	StartMinimized       bool                 `json:"start_minimized,omitempty"`
	ShortcutsInitialized bool                 `json:"shortcuts_initialized,omitempty"`
	Notifications        *NotificationPrefs   `json:"notifications,omitempty"`
	Accounts             []AccountConfig      `json:"accounts"`
	MT5AutoLaunch        []MT5AutoLaunchEntry `json:"mt5_auto_launch,omitempty"`
}

// Vault mengelola penyimpanan terenkripsi di %LOCALAPPDATA%\RekaviaConnector
// tanpa pernah menyentuh file sistem atau membutuhkan hak Administrator.
type Vault struct {
	mu   sync.Mutex
	path string
	data VaultData
}

// DefaultDir mengembalikan direktori data lokal per-user.
func DefaultDir() (string, error) {
	base, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("membaca folder konfigurasi user: %w", err)
	}
	dir := filepath.Join(base, "RekaviaConnector")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", fmt.Errorf("membuat folder data lokal: %w", err)
	}
	return dir, nil
}

// Open membuka atau membuat brankas terenkripsi di path yang diberikan.
func Open(path string) (*Vault, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	v := &Vault{
		path: path,
		data: VaultData{
			ServerURL: "https://app.ilatrading.com",
			DeviceID:  "win-" + uuid.NewString(),
			Accounts:  []AccountConfig{},
		},
	}

	raw, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			if saveErr := v.saveLocked(); saveErr != nil {
				return nil, saveErr
			}
			return v, nil
		}
		return nil, err
	}

	plain, err := unprotectBytes(raw)
	if err != nil {
		return nil, fmt.Errorf("gagal membuka brankas terenkripsi: %w", err)
	}
	if err := json.Unmarshal(plain, &v.data); err != nil {
		return nil, fmt.Errorf("format brankas tidak sah: %w", err)
	}
	trimmedServer := strings.TrimRight(strings.TrimSpace(v.data.ServerURL), "/")
	if trimmedServer == "" ||
		strings.EqualFold(trimmedServer, "https://rekavia.com") ||
		strings.EqualFold(trimmedServer, "https://www.rekavia.com") ||
		strings.EqualFold(trimmedServer, "https://ilatrading.com") ||
		strings.EqualFold(trimmedServer, "https://www.ilatrading.com") {
		v.data.ServerURL = "https://app.ilatrading.com"
		_ = v.saveLocked()
	}
	if strings.TrimSpace(v.data.DeviceID) == "" {
		v.data.DeviceID = "win-" + uuid.NewString()
	}
	if v.data.Accounts == nil {
		v.data.Accounts = []AccountConfig{}
	}
	return v, nil
}

func (v *Vault) Snapshot() VaultData {
	v.mu.Lock()
	defer v.mu.Unlock()
	out := v.data
	out.Accounts = append([]AccountConfig(nil), v.data.Accounts...)
	out.MT5AutoLaunch = append([]MT5AutoLaunchEntry(nil), v.data.MT5AutoLaunch...)
	return out
}

func (v *Vault) UpsertMT5AutoLaunch(entry MT5AutoLaunchEntry) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	entry.AccountID = strings.TrimSpace(entry.AccountID)
	entry.InstallDir = strings.TrimSpace(entry.InstallDir)
	entry.DataDir = strings.TrimSpace(entry.DataDir)
	if entry.AccountID == "" || entry.InstallDir == "" {
		return errors.New("account_id dan install_dir MT5 wajib diisi")
	}
	if entry.DataDir == "" {
		entry.DataDir = entry.InstallDir
	}
	for i := range v.data.MT5AutoLaunch {
		if v.data.MT5AutoLaunch[i].AccountID == entry.AccountID {
			v.data.MT5AutoLaunch[i] = entry
			return v.saveLocked()
		}
	}
	v.data.MT5AutoLaunch = append(v.data.MT5AutoLaunch, entry)
	return v.saveLocked()
}

func (v *Vault) SetMT5AutoLaunchEnabled(accountID string, enabled bool) (MT5AutoLaunchEntry, bool, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	accountID = strings.TrimSpace(accountID)
	for i := range v.data.MT5AutoLaunch {
		if v.data.MT5AutoLaunch[i].AccountID == accountID {
			v.data.MT5AutoLaunch[i].Enabled = enabled
			if err := v.saveLocked(); err != nil {
				return MT5AutoLaunchEntry{}, true, err
			}
			return v.data.MT5AutoLaunch[i], true, nil
		}
	}
	return MT5AutoLaunchEntry{}, false, nil
}

func (v *Vault) SetServerURL(rawURL string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	trimmed := strings.TrimRight(strings.TrimSpace(rawURL), "/")
	if trimmed == "" {
		return errors.New("server URL wajib diisi")
	}
	v.data.ServerURL = trimmed
	return v.saveLocked()
}

func (v *Vault) SetStartMinimized(enabled bool) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.data.StartMinimized = enabled
	return v.saveLocked()
}

func (v *Vault) NotificationPrefs() NotificationPrefs {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.data.Notifications == nil {
		return DefaultNotificationPrefs()
	}
	return *v.data.Notifications
}

func (v *Vault) SetNotificationPrefs(prefs NotificationPrefs) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	cp := prefs
	v.data.Notifications = &cp
	return v.saveLocked()
}

func (v *Vault) MarkShortcutsInitialized() error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.data.ShortcutsInitialized {
		return nil
	}
	v.data.ShortcutsInitialized = true
	return v.saveLocked()
}

func (v *Vault) UpsertAccount(acc AccountConfig) (AccountConfig, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if strings.TrimSpace(acc.ID) == "" {
		acc.ID = uuid.NewString()
	}
	acc.Label = strings.TrimSpace(acc.Label)
	acc.BrokerType = strings.ToLower(strings.TrimSpace(acc.BrokerType))
	acc.ConnectorToken = strings.TrimSpace(acc.ConnectorToken)
	if acc.BrokerType != "matchtrader" && acc.BrokerType != "ctrader" {
		return AccountConfig{}, fmt.Errorf("broker_type tidak didukung: %q", acc.BrokerType)
	}
	if acc.ConnectorToken == "" {
		return AccountConfig{}, errors.New("connector_token wajib diisi")
	}

	updated := false
	for i := range v.data.Accounts {
		if v.data.Accounts[i].ID == acc.ID {
			v.data.Accounts[i] = acc
			updated = true
			break
		}
	}
	if !updated {
		v.data.Accounts = append(v.data.Accounts, acc)
	}
	if err := v.saveLocked(); err != nil {
		return AccountConfig{}, err
	}
	return acc, nil
}

func (v *Vault) UpdateCTraderTokens(id, accessToken, refreshToken string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	for i := range v.data.Accounts {
		if v.data.Accounts[i].ID == id {
			v.data.Accounts[i].CTraderAccessToken = accessToken
			if refreshToken != "" {
				v.data.Accounts[i].CTraderRefreshToken = refreshToken
			}
			return v.saveLocked()
		}
	}
	return nil
}

func (v *Vault) DeleteAccount(id string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	out := v.data.Accounts[:0]
	for _, a := range v.data.Accounts {
		if a.ID != id {
			out = append(out, a)
		}
	}
	v.data.Accounts = out
	return v.saveLocked()
}

func (v *Vault) saveLocked() error {
	plain, err := json.Marshal(v.data)
	if err != nil {
		return err
	}
	enc, err := protectBytes(plain)
	if err != nil {
		return err
	}
	tmp := v.path + ".tmp"
	if err := os.WriteFile(tmp, enc, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, v.path)
}
