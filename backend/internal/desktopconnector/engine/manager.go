package engine

import (
	"context"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"ila/backend/internal/desktopconnector/store"
)

// AlertEvent merepresentasikan satu notifikasi native (Desktop Toast / Android Notification)
// baik dari perubahan status koneksi broker maupun event trading real-time dari server.
type AlertEvent struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	Level string `json:"level,omitempty"` // info | success | warning | error
	URL   string `json:"url,omitempty"`
	Tag   string `json:"tag,omitempty"`
}

// Manager mengorkestrasi seluruh worker akun pada Desktop Connector dengan
// lifecycle context terstruktur (zero goroutine leak saat reload atau keluar).
type Manager struct {
	vault         *store.Vault
	factory       BrokerFactory
	logs          *RingLog
	paused        atomic.Bool
	devName       string
	clientType    string
	clientVersion string

	mu           sync.Mutex
	rootCtx      context.Context
	cancel       context.CancelFunc
	workers      map[string]*managedWorker
	wg           sync.WaitGroup
	onAlert      func(AlertEvent)
	recentAlerts map[string]time.Time
}

type managedWorker struct {
	worker *accountWorker
	cancel context.CancelFunc
}

func NewManager(vault *store.Vault, factory BrokerFactory, logs *RingLog) *Manager {
	if factory == nil {
		factory = DefaultBrokerFactory
	}
	if logs == nil {
		logs = NewRingLog("")
	}
	host, _ := os.Hostname()
	if host == "" {
		host = "Windows-PC"
	}
	return &Manager{
		vault:         vault,
		factory:       factory,
		logs:          logs,
		devName:       host,
		clientType:    "desktop",
		clientVersion: desktopClientVersion,
		workers:       make(map[string]*managedWorker),
		recentAlerts:  make(map[string]time.Time),
	}
}

// SetAlertHandler mendaftarkan penerima notifikasi native untuk Desktop/Android.
func (m *Manager) SetAlertHandler(fn func(AlertEvent)) {
	m.mu.Lock()
	m.onAlert = fn
	m.mu.Unlock()
}

// EmitAlert menyalurkan notifikasi ke handler dengan deduplikasi singkat per Tag
// agar satu sinyal pada multi-akun tidak memicu notifikasi ganda.
func (m *Manager) EmitAlert(ev AlertEvent) {
	ev.Title = strings.TrimSpace(ev.Title)
	ev.Body = strings.TrimSpace(ev.Body)
	if ev.Title == "" && ev.Body == "" {
		return
	}
	if ev.Level == "" {
		ev.Level = "info"
	}

	m.mu.Lock()
	fn := m.onAlert
	if fn == nil {
		m.mu.Unlock()
		return
	}
	now := time.Now()
	if ev.Tag != "" {
		if prev, ok := m.recentAlerts[ev.Tag]; ok && now.Sub(prev) < 4*time.Second {
			m.mu.Unlock()
			return
		}
		m.recentAlerts[ev.Tag] = now
		if len(m.recentAlerts) > 64 {
			for k, ts := range m.recentAlerts {
				if now.Sub(ts) > 15*time.Second {
					delete(m.recentAlerts, k)
				}
			}
		}
	}
	m.mu.Unlock()

	go fn(ev)
}

// SetIdentity mengatur jenis klien ("desktop" / "android") dan nama perangkat.
func (m *Manager) SetIdentity(clientType, deviceName string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if clientType != "" {
		m.clientType = clientType
	}
	if deviceName != "" {
		m.devName = deviceName
	}
}

// SetClientVersion menyetel versi aplikasi yang dikirim pada header & heartbeat ke server.
func (m *Manager) SetClientVersion(version string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if v := strings.TrimSpace(version); v != "" {
		m.clientVersion = v
	}
}

// TriggerReconnect menyegarkan koneksi seluruh worker (mis. saat HP pindah Wi-Fi <-> 4G)
// tanpa membongkar worker agar state notifikasi dan posisi terpantau tetap utuh.
func (m *Manager) TriggerReconnect() {
	m.logs.Add("INFO", "Jaringan", "Perubahan jaringan terdeteksi; menyegarkan koneksi konektor")
	m.mu.Lock()
	workers := make([]*accountWorker, 0, len(m.workers))
	for _, mw := range m.workers {
		workers = append(workers, mw.worker)
	}
	m.mu.Unlock()
	if len(workers) == 0 {
		m.Reload()
		return
	}
	for _, w := range workers {
		w.triggerWSReconnect()
	}
}

func (m *Manager) Start(parent context.Context) {
	m.mu.Lock()
	m.rootCtx, m.cancel = context.WithCancel(parent)
	m.mu.Unlock()
	m.Reload()
}

func (m *Manager) Stop() {
	m.mu.Lock()
	cancel := m.cancel
	m.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	m.wg.Wait()
}

func (m *Manager) SetPaused(p bool) {
	prev := m.paused.Swap(p)
	if prev == p {
		return
	}
	if p {
		m.logs.Add("WARN", "Sistem", "Auto-Execute dijeda sementara")
		m.EmitAlert(AlertEvent{
			Title: "Konektor Dijeda",
			Body:  "Auto-eksekusi dari perangkat ini dijeda sementara.",
			Level: "warning",
			URL:   "/app/akun",
			Tag:   "connector:paused",
		})
	} else {
		m.logs.Add("INFO", "Sistem", "Auto-Execute dilanjutkan")
		m.EmitAlert(AlertEvent{
			Title: "Konektor Aktif Kembali",
			Body:  "Auto-eksekusi dari perangkat ini telah dilanjutkan.",
			Level: "success",
			URL:   "/app/akun",
			Tag:   "connector:resumed",
		})
	}
}

func (m *Manager) Paused() bool {
	return m.paused.Load()
}

func (m *Manager) Logs() []LogEntry {
	return m.logs.List()
}

// Reload menyelaraskan daftar worker aktif dengan isi vault terenkripsi.
func (m *Manager) Reload() {
	snap := m.vault.Snapshot()

	m.mu.Lock()
	defer m.mu.Unlock()
	if m.rootCtx == nil {
		return
	}

	// Hentikan semua worker lama lalu jalankan ulang secara bersih agar perubahan
	// token/server URL langsung berlaku tanpa meninggalkan goroutine yatim.
	for id, mw := range m.workers {
		mw.cancel()
		delete(m.workers, id)
	}

	for _, acc := range snap.Accounts {
		if !acc.Enabled {
			continue
		}
		wCtx, wCancel := context.WithCancel(m.rootCtx)
		w := newAccountWorker(
			snap.ServerURL,
			snap.DeviceID,
			m.devName,
			m.clientType,
			acc,
			m.factory,
			m.logs,
			&m.paused,
			func(id, accessToken, refreshToken string) {
				_ = m.vault.UpdateCTraderTokens(id, accessToken, refreshToken)
			},
			m.EmitAlert,
		)
		if m.clientVersion != "" {
			w.api.clientVersion = m.clientVersion
		}
		m.workers[acc.ID] = &managedWorker{worker: w, cancel: wCancel}
		m.wg.Add(1)
		go func(ctx context.Context, wk *accountWorker) {
			defer m.wg.Done()
			wk.run(ctx)
		}(wCtx, w)
	}
}

// Statuses mengembalikan status real-time seluruh akun (termasuk yang nonaktif).
func (m *Manager) Statuses() []WorkerStatus {
	snap := m.vault.Snapshot()
	m.mu.Lock()
	defer m.mu.Unlock()

	out := make([]WorkerStatus, 0, len(snap.Accounts))
	for _, acc := range snap.Accounts {
		if mw, ok := m.workers[acc.ID]; ok {
			out = append(out, mw.worker.snapshot())
		} else {
			out = append(out, WorkerStatus{
				ID:         acc.ID,
				Label:      acc.Label,
				BrokerType: acc.BrokerType,
				Enabled:    acc.Enabled,
			})
		}
	}
	return out
}
