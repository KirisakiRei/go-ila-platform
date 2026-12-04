package ui

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"net"
	"net/http"
	"strings"
	"time"

	"ila/backend/internal/desktopconnector/engine"
	"ila/backend/internal/desktopconnector/store"
)

//go:embed index.html
var indexHTML []byte

// Server menyajikan UI dashboard lokal di 127.0.0.1 dengan token sesi acak
// agar situs eksternal di browser tidak bisa mengakses API konektor lokal.
type Server struct {
	vault      *store.Vault
	manager    *engine.Manager
	localToken string
	onShutdown func()
	srv        *http.Server
	addr       string
}

func NewServer(vault *store.Vault, manager *engine.Manager, onShutdown func()) (*Server, error) {
	buf := make([]byte, 16)
	_, _ = rand.Read(buf)
	token := hex.EncodeToString(buf)

	s := &Server{
		vault:      vault,
		manager:    manager,
		localToken: token,
		onShutdown: onShutdown,
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/", s.handleIndex)
	mux.HandleFunc("/local/status", s.guard(s.handleStatus))
	mux.HandleFunc("/local/accounts", s.guard(s.handleAccounts))
	mux.HandleFunc("/local/accounts/", s.guard(s.handleAccountByID))
	mux.HandleFunc("/local/pause", s.guard(s.handlePause))
	mux.HandleFunc("/local/shutdown", s.guard(s.handleShutdown))

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	s.addr = ln.Addr().String()
	s.srv = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() {
		_ = s.srv.Serve(ln)
	}()
	return s, nil
}

func (s *Server) URL() string {
	return "http://" + s.addr + "/?token=" + s.localToken
}

func (s *Server) Close(ctx context.Context) error {
	if s.srv == nil {
		return nil
	}
	return s.srv.Shutdown(ctx)
}

func (s *Server) guard(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		got := strings.TrimSpace(r.Header.Get("X-Local-Token"))
		if subtle.ConstantTimeCompare([]byte(got), []byte(s.localToken)) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "token sesi lokal tidak sah"})
			return
		}
		next(w, r)
	}
}

func (s *Server) handleIndex(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(indexHTML)
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	snap := s.vault.Snapshot()
	writeJSON(w, http.StatusOK, map[string]any{
		"server_url": snap.ServerURL,
		"device_id":  snap.DeviceID,
		"paused":     s.manager.Paused(),
		"accounts":   s.manager.Statuses(),
		"logs":       s.manager.Logs(),
	})
}

func (s *Server) handleAccounts(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	var acc store.AccountConfig
	if err := json.NewDecoder(r.Body).Decode(&acc); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "format JSON tidak sah"})
		return
	}
	saved, err := s.vault.UpsertAccount(acc)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.manager.Reload()
	writeJSON(w, http.StatusCreated, map[string]string{"id": saved.ID})
}

func (s *Server) handleAccountByID(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/local/accounts/")
	if err := s.vault.DeleteAccount(id); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.manager.Reload()
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) handlePause(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	var body struct {
		Paused bool `json:"paused"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	s.manager.SetPaused(body.Paused)
	writeJSON(w, http.StatusOK, map[string]bool{"paused": s.manager.Paused()})
}

func (s *Server) handleShutdown(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"stopping": true})
	if s.onShutdown != nil {
		go s.onShutdown()
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
