package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestBridgeEndToEndAndHostAllowlist(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok-123" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.Header.Get("X-Device-Id") != "dev-abc" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()

	dir := t.TempDir()
	cfg := &bridgeConfig{
		bridgeDir:     dir,
		allowedHosts:  parseAllowedHosts(srv.URL),
		httpClient:    srv.Client(),
		pollInterval:  10 * time.Millisecond,
		aliveInterval: time.Second,
	}

	if err := cfg.writeAlive(); err != nil {
		t.Fatalf("writeAlive failed: %v", err)
	}

	// 1. Valid request to allowlisted host
	reqPath := filepath.Join(dir, "req_1001.req")
	payload := strings.Join([]string{
		"POST",
		srv.URL,
		"/api/v1/connector/heartbeat",
		"tok-123",
		"dev-abc",
		"MT5-1001",
		"5000",
		`{"equity":1000}`,
	}, "\n")
	if err := os.WriteFile(reqPath, []byte(payload), 0o600); err != nil {
		t.Fatalf("write req: %v", err)
	}

	cfg.executeOne(context.Background(), reqPath)

	respBytes, err := os.ReadFile(filepath.Join(dir, "resp_1001.res"))
	if err != nil {
		t.Fatalf("read resp: %v", err)
	}
	if string(respBytes) != "200\n{\"ok\":true}" {
		t.Fatalf("unexpected response: %q", string(respBytes))
	}

	// 2. Disallowed host must be blocked with 403
	badPath := filepath.Join(dir, "req_bad.req")
	badPayload := strings.Join([]string{
		"GET",
		"https://evil.example.com",
		"/steal",
		"tok-123",
		"dev-abc",
		"MT5-1001",
		"5000",
		"",
	}, "\n")
	if err := os.WriteFile(badPath, []byte(badPayload), 0o600); err != nil {
		t.Fatalf("write bad req: %v", err)
	}
	cfg.executeOne(context.Background(), badPath)

	badResp, err := os.ReadFile(filepath.Join(dir, "resp_bad.res"))
	if err != nil {
		t.Fatalf("read bad resp: %v", err)
	}
	if !strings.HasPrefix(string(badResp), "403\n") {
		t.Fatalf("expected 403 for disallowed host, got: %q", string(badResp))
	}
}
