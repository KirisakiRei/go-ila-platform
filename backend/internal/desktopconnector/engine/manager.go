package engine

import (
	"context"
	"os"
	"sync"
	"sync/atomic"

	"ila/backend/internal/desktopconnector/store"
)

// Manager mengorkestrasi seluruh worker akun pada Desktop Connector dengan
// lifecycle context terstruktur (zero goroutine leak saat reload atau keluar).
type Manager struct {
	vault      *store.Vault
	factory    BrokerFactory
	logs       *RingLog
	paused     atomic.Bool
	devName    string
	clientType string

	mu      sync.Mutex
	rootCtx context.Context
	cancel  context.CancelFunc
	workers map[string]*managedWorker
	wg      sync.WaitGroup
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
		vault:      vault,
		factory:    factory,
		logs:       logs,
		devName:    host,
		clientType: "desktop",
		workers:    make(map[string]*managedWorker),
	}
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

// TriggerReconnect menyegarkan koneksi seluruh worker (mis. saat HP pindah Wi-Fi <-> 4G).
func (m *Manager) TriggerReconnect() {
	m.logs.Add("INFO", "Jaringan", "Perubahan jaringan terdeteksi; menyegarkan koneksi konektor")
	m.Reload()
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
	m.paused.Store(p)
	if p {
		m.logs.Add("WARN", "Sistem", "Auto-Execute dijeda sementara")
	} else {
		m.logs.Add("INFO", "Sistem", "Auto-Execute dilanjutkan")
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
		)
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
