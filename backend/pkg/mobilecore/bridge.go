// Package mobilecore menyediakan antarmuka kompatibel gomobile bind
// untuk menjalankan mesin Local Connector (cTrader & Match-Trader) di Android
// tanpa Firebase dan tanpa memory leak.
//
// Seluruh fungsi ekspor hanya menggunakan tipe primitif (string, bool, error)
// agar kompilasi `gomobile bind -target=android` menghasilkan rekavia-core.aar
// yang bersih dan ringan.
package mobilecore

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"

	"ila/backend/internal/desktopconnector/engine"
	"ila/backend/internal/desktopconnector/store"
)

type runtimeState struct {
	vault   *store.Vault
	manager *engine.Manager
	dataDir string
}

// AlertListener diterima dari Kotlin Android untuk menampilkan notifikasi native
// setiap kali status koneksi broker berubah atau alert sinyal/order masuk.
type AlertListener interface {
	OnAlert(payloadJSON string)
}

var (
	mu            sync.Mutex
	state         *runtimeState
	alertListener AlertListener
)

// SetAlertListener mendaftarkan (atau menghapus dengan nil) penerima notifikasi Android.
func SetAlertListener(listener AlertListener) {
	mu.Lock()
	alertListener = listener
	cur := state
	mu.Unlock()

	if cur != nil && cur.manager != nil {
		attachMobileAlertHandler(cur.manager)
	}
}

func attachMobileAlertHandler(mgr *engine.Manager) {
	mgr.SetAlertHandler(func(ev engine.AlertEvent) {
		mu.Lock()
		l := alertListener
		mu.Unlock()
		if l == nil {
			return
		}
		b, err := json.Marshal(ev)
		if err != nil {
			return
		}
		l.OnAlert(string(b))
	})
}

type statusPayload struct {
	Running   bool                  `json:"running"`
	Paused    bool                  `json:"paused"`
	ServerURL string                `json:"server_url"`
	DeviceID  string                `json:"device_id"`
	Accounts  []engine.WorkerStatus `json:"accounts"`
	Logs      []engine.LogEntry     `json:"logs"`
}

type accountSummary struct {
	ID         string `json:"id"`
	Label      string `json:"label"`
	BrokerType string `json:"broker_type"`
	Enabled    bool   `json:"enabled"`
}

// Start menyalakan mesin konektor Android di direktori privat aplikasi.
// masterKeyHex (opsional, direkomendasikan) adalah hex 32-byte dari Android Keystore.
func Start(dataDir, serverURL, deviceName, masterKeyHex string) error {
	return startInternal(dataDir, serverURL, deviceName, masterKeyHex, nil)
}

func startInternal(dataDir, serverURL, deviceName, masterKeyHex string, factory engine.BrokerFactory) error {
	dataDir = strings.TrimSpace(dataDir)
	if dataDir == "" {
		return errors.New("dataDir wajib diisi")
	}

	mu.Lock()
	defer mu.Unlock()

	if state != nil {
		if strings.TrimSpace(serverURL) != "" {
			if err := state.vault.SetServerURL(serverURL); err != nil {
				return err
			}
		}
		if strings.TrimSpace(deviceName) != "" {
			state.manager.SetIdentity("android", strings.TrimSpace(deviceName))
		}
		state.manager.Reload()
		return nil
	}

	if trimmedKey := strings.TrimSpace(masterKeyHex); trimmedKey != "" {
		rawKey, err := hex.DecodeString(trimmedKey)
		if err != nil || len(rawKey) < 16 {
			return errors.New("masterKeyHex harus berupa hex valid minimal 16 byte")
		}
		store.SetMasterKey(rawKey)
	}

	vaultPath := filepath.Join(dataDir, "vault.enc")
	vault, err := store.Open(vaultPath)
	if err != nil {
		return fmt.Errorf("gagal membuka vault mobile: %w", err)
	}

	if strings.TrimSpace(serverURL) != "" {
		if err := vault.SetServerURL(serverURL); err != nil {
			return err
		}
	}

	logs := engine.NewRingLog(filepath.Join(dataDir, "connector.log"))
	mgr := engine.NewManager(vault, factory, logs)
	name := strings.TrimSpace(deviceName)
	if name == "" {
		name = "Android-Device"
	}
	mgr.SetIdentity("android", name)
	attachMobileAlertHandler(mgr)
	mgr.Start(context.Background())

	state = &runtimeState{
		vault:   vault,
		manager: mgr,
		dataDir: dataDir,
	}
	return nil
}

// Stop menghentikan seluruh worker dan memastikan tidak ada goroutine tertinggal.
func Stop() {
	mu.Lock()
	cur := state
	state = nil
	mu.Unlock()

	if cur != nil && cur.manager != nil {
		cur.manager.Stop()
	}
}

// IsRunning mengembalikan true apabila mesin konektor sedang aktif.
func IsRunning() bool {
	mu.Lock()
	defer mu.Unlock()
	return state != nil
}

// SetServerURL mengubah alamat server Rekavia lalu memuat ulang koneksi worker.
func SetServerURL(serverURL string) error {
	mu.Lock()
	cur := state
	mu.Unlock()
	if cur == nil {
		return errors.New("konektor belum dijalankan")
	}
	if err := cur.vault.SetServerURL(serverURL); err != nil {
		return err
	}
	cur.manager.Reload()
	return nil
}

// SetPaused menjeda atau melanjutkan auto-eksekusi tanpa mematikan koneksi heartbeat.
func SetPaused(paused bool) {
	mu.Lock()
	cur := state
	mu.Unlock()
	if cur != nil {
		cur.manager.SetPaused(paused)
	}
}

// IsPaused mengembalikan status jeda saat ini.
func IsPaused() bool {
	mu.Lock()
	cur := state
	mu.Unlock()
	if cur == nil {
		return false
	}
	return cur.manager.Paused()
}

// UpsertAccountJSON menambahkan atau memperbarui 1 konfigurasi akun broker di vault terenkripsi.
func UpsertAccountJSON(rawJSON string) (string, error) {
	mu.Lock()
	cur := state
	mu.Unlock()
	if cur == nil {
		return "", errors.New("konektor belum dijalankan")
	}

	var cfg store.AccountConfig
	if err := json.Unmarshal([]byte(rawJSON), &cfg); err != nil {
		return "", fmt.Errorf("JSON akun tidak sah: %w", err)
	}

	saved, err := cur.vault.UpsertAccount(cfg)
	if err != nil {
		return "", err
	}
	cur.manager.Reload()

	out, err := json.Marshal(accountSummary{
		ID:         saved.ID,
		Label:      saved.Label,
		BrokerType: saved.BrokerType,
		Enabled:    saved.Enabled,
	})
	if err != nil {
		return "", err
	}
	return string(out), nil
}

// DeleteAccount menghapus akun dari vault lokal dan menghentikan worker-nya.
func DeleteAccount(id string) error {
	mu.Lock()
	cur := state
	mu.Unlock()
	if cur == nil {
		return errors.New("konektor belum dijalankan")
	}
	if err := cur.vault.DeleteAccount(strings.TrimSpace(id)); err != nil {
		return err
	}
	cur.manager.Reload()
	return nil
}

// OnNetworkChanged dipanggil Android ConnectivityManager saat perangkat berpindah Wi-Fi <-> seluler.
func OnNetworkChanged() {
	mu.Lock()
	cur := state
	mu.Unlock()
	if cur != nil {
		cur.manager.TriggerReconnect()
	}
}

// StatusJSON mengembalikan ringkasan status real-time seluruh worker dan log ringkas (bounded).
func StatusJSON() string {
	mu.Lock()
	cur := state
	mu.Unlock()

	if cur == nil {
		b, _ := json.Marshal(statusPayload{
			Running:  false,
			Accounts: []engine.WorkerStatus{},
			Logs:     []engine.LogEntry{},
		})
		return string(b)
	}

	snap := cur.vault.Snapshot()
	payload := statusPayload{
		Running:   true,
		Paused:    cur.manager.Paused(),
		ServerURL: snap.ServerURL,
		DeviceID:  snap.DeviceID,
		Accounts:  cur.manager.Statuses(),
		Logs:      cur.manager.Logs(),
	}
	b, _ := json.Marshal(payload)
	return string(b)
}

// ConnectorAuthToken mengembalikan satu token konektor aktif dari vault terenkripsi
// agar auto-updater Android dapat mengunduh APK terautentikasi.
func ConnectorAuthToken() string {
	mu.Lock()
	cur := state
	mu.Unlock()
	if cur == nil || cur.vault == nil {
		return ""
	}
	snap := cur.vault.Snapshot()
	for _, onlyEnabled := range []bool{true, false} {
		for _, acc := range snap.Accounts {
			if acc.Enabled != onlyEnabled {
				continue
			}
			if tok := strings.TrimSpace(acc.ConnectorToken); tok != "" {
				return tok
			}
		}
	}
	return ""
}
