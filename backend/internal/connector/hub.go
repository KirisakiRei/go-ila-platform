package connector

import "sync"

// Hub membangunkan koneksi Long-Polling (/poll) dan WebSocket (/ws) milik satu
// akun broker secara instan (<10ms) ketika perintah baru masuk.
type Hub struct {
	mu   sync.Mutex
	subs map[string]map[chan struct{}]struct{}
}

func NewHub() *Hub {
	return &Hub{
		subs: make(map[string]map[chan struct{}]struct{}),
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
