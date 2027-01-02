package ctrader

import (
	"fmt"
	"io"
	"sync"
	"time"

	"github.com/diegobernardes/ctrader"
	"github.com/diegobernardes/ctrader/openapi"
	"golang.org/x/exp/slog"
	"google.golang.org/protobuf/proto"
)

type hubKey struct {
	clientID string
	live     bool
}

// sharedSocket memultipleks banyak akun cTrader (berbeda user) di atas satu
// koneksi TCP/TLS Open API per lingkungan (Live / Demo) agar eksekusi cepat
// tanpa cold-start dan hemat memori VPS.
type sharedSocket struct {
	key      hubKey
	oa       *ctrader.Client
	mu       sync.RWMutex
	accounts map[int64]*Client
}

func (s *sharedSocket) register(ctidAccID int64, c *Client) {
	s.mu.Lock()
	s.accounts[ctidAccID] = c
	s.mu.Unlock()
}

func (s *sharedSocket) unregister(ctidAccID int64, c *Client) {
	s.mu.Lock()
	if cur, ok := s.accounts[ctidAccID]; ok && cur == c {
		delete(s.accounts, ctidAccID)
	}
	s.mu.Unlock()
}

func (s *sharedSocket) handleEvent(msg proto.Message) {
	switch ev := msg.(type) {
	case *openapi.ProtoOASpotEvent:
		s.mu.RLock()
		c := s.accounts[ev.GetCtidTraderAccountId()]
		s.mu.RUnlock()
		if c != nil {
			c.onSpotEvent(ev)
		}
	case *openapi.ProtoOAAccountsTokenInvalidatedEvent:
		s.mu.RLock()
		for _, id := range ev.GetCtidTraderAccountIds() {
			if c := s.accounts[id]; c != nil {
				c.invalidateAuth()
			}
		}
		s.mu.RUnlock()
	case *openapi.ProtoOAClientDisconnectEvent:
		s.mu.RLock()
		for _, c := range s.accounts {
			c.invalidateAuth()
		}
		s.mu.RUnlock()
		dropSharedSocket(s.key, s)
	}
}

var (
	hubMu      sync.Mutex
	hubSockets = make(map[hubKey]*sharedSocket)
)

func getSharedSocket(clientID, clientSecret string, live bool) (*sharedSocket, error) {
	key := hubKey{clientID: clientID, live: live}

	hubMu.Lock()
	if existing, ok := hubSockets[key]; ok {
		hubMu.Unlock()
		return existing, nil
	}
	hubMu.Unlock()

	sock := &sharedSocket{
		key:      key,
		accounts: make(map[int64]*Client),
	}
	oa := &ctrader.Client{
		ApplicationClientID: clientID,
		ApplicationSecret:   clientSecret,
		Logger:              slog.New(slog.NewTextHandler(io.Discard, nil)),
		Deadline:            10 * time.Second,
		Live:                live,
		HandlerEvent:        sock.handleEvent,
	}
	if err := oa.Start(); err != nil {
		return nil, fmt.Errorf("gagal memulai koneksi Open API cTrader: %w", err)
	}
	sock.oa = oa

	hubMu.Lock()
	if existing, ok := hubSockets[key]; ok {
		hubMu.Unlock()
		_ = oa.Stop()
		return existing, nil
	}
	hubSockets[key] = sock
	hubMu.Unlock()
	return sock, nil
}

func dropSharedSocket(key hubKey, target *sharedSocket) {
	if target == nil {
		return
	}
	var removed bool
	hubMu.Lock()
	if cur, ok := hubSockets[key]; ok && cur == target {
		delete(hubSockets, key)
		removed = true
	}
	hubMu.Unlock()
	if removed {
		target.mu.RLock()
		clients := make([]*Client, 0, len(target.accounts))
		for _, c := range target.accounts {
			clients = append(clients, c)
		}
		target.mu.RUnlock()
		for _, c := range clients {
			c.invalidateAuth()
		}
		if target.oa != nil {
			go func(oa *ctrader.Client) {
				_ = oa.Stop()
			}(target.oa)
		}
	}
}
