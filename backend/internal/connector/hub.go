package connector

import "sync"

// AlertEvent adalah payload notifikasi real-time dari server (sinyal, eksekusi,
// break even, partial close, TP/SL) yang diteruskan ke aplikasi Desktop & Android
// melalui koneksi WebSocket konektor tanpa membutuhkan Firebase/Web Push.
type AlertEvent struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	Level string `json:"level,omitempty"` // info | success | warning | error
	URL   string `json:"url,omitempty"`
	Tag   string `json:"tag,omitempty"`
}

// Hub membangunkan koneksi Long-Polling (/poll) dan WebSocket (/ws) milik satu
// akun broker secara instan (<10ms) ketika perintah baru atau alert masuk.
type Hub struct {
	mu     sync.Mutex
	subs   map[string]map[chan struct{}]struct{}
	alerts map[string]map[chan AlertEvent]struct{}
}

func NewHub() *Hub {
	return &Hub{
		subs:   make(map[string]map[chan struct{}]struct{}),
		alerts: make(map[string]map[chan AlertEvent]struct{}),
	}
}

// Subscribe mendaftarkan satu kanal bangun untuk accountID dan mengembalikan
// fungsi unsubscribe agar tidak ada kebocoran memori atau goroutine.
func (h *Hub) Subscribe(accountID string) (<-chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	h.mu.Lock()
	if h.subs[accountID] == nil {
		h.subs[accountID] = make(map[chan struct{}]struct{})
	}
	h.subs[accountID][ch] = struct{}{}
	h.mu.Unlock()

	unsub := func() {
		h.mu.Lock()
		if set, ok := h.subs[accountID]; ok {
			delete(set, ch)
			if len(set) == 0 {
				delete(h.subs, accountID)
			}
		}
		h.mu.Unlock()
	}
	return ch, unsub
}

// Notify membangunkan seluruh subscriber aktif untuk accountID tanpa blocking.
func (h *Hub) Notify(accountID string) {
	h.mu.Lock()
	set := h.subs[accountID]
	targets := make([]chan struct{}, 0, len(set))
	for ch := range set {
		targets = append(targets, ch)
	}
	h.mu.Unlock()

	for _, ch := range targets {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

// ActiveSubscribers mengembalikan jumlah koneksi yang sedang menunggu untuk accountID.
func (h *Hub) ActiveSubscribers(accountID string) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.subs[accountID])
}

// SubscribeAlerts mendaftarkan satu kanal alert real-time untuk userID.
func (h *Hub) SubscribeAlerts(userID string) (<-chan AlertEvent, func()) {
	ch := make(chan AlertEvent, 8)
	h.mu.Lock()
	if h.alerts == nil {
		h.alerts = make(map[string]map[chan AlertEvent]struct{})
	}
	if h.alerts[userID] == nil {
		h.alerts[userID] = make(map[chan AlertEvent]struct{})
	}
	h.alerts[userID][ch] = struct{}{}
	h.mu.Unlock()

	unsub := func() {
		h.mu.Lock()
		if set, ok := h.alerts[userID]; ok {
			delete(set, ch)
			if len(set) == 0 {
				delete(h.alerts, userID)
			}
		}
		h.mu.Unlock()
	}
	return ch, unsub
}

// BroadcastAlert meneruskan satu AlertEvent ke seluruh konektor aktif milik userID tanpa blocking.
func (h *Hub) BroadcastAlert(userID string, ev AlertEvent) {
	if userID == "" {
		return
	}
	h.mu.Lock()
	set := h.alerts[userID]
	targets := make([]chan AlertEvent, 0, len(set))
	for ch := range set {
		targets = append(targets, ch)
	}
	h.mu.Unlock()

	for _, ch := range targets {
		select {
		case ch <- ev:
		default:
		}
	}
}
