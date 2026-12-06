//go:build windows

package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestDesktopUpdaterSendsBearerAndRetriesOn401(t *testing.T) {
	payload := []byte("rekavia-updater-test-binary")
	sum := sha256.Sum256(payload)
	wantHash := hex.EncodeToString(sum[:])

	var seenAuth []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/connectors/latest":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": map[string]any{
					"desktop_win": map[string]any{
						"version":      "9.9.9",
						"sha256":       wantHash,
						"size_bytes":   len(payload),
						"download_url": "/api/v1/connectors/downloads/desktop-win",
						"notes":        "test",
					},
				},
			})
		case "/api/v1/connectors/downloads/desktop-win":
			auth := r.Header.Get("Authorization")
			seenAuth = append(seenAuth, auth)
			if auth != "Bearer valid-tok" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			_, _ = w.Write(payload)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	u := newDesktopUpdater(t.TempDir(), srv.URL, nil, func() []string {
		return []string{"revoked-tok", "valid-tok"}
	}, nil)
	st := u.CheckAndDownload(context.Background())
	if st.Status != "ready" {
		t.Fatalf("status=%q err=%q, want ready", st.Status, st.Error)
	}
	if len(seenAuth) != 2 || seenAuth[0] != "Bearer revoked-tok" || seenAuth[1] != "Bearer valid-tok" {
		t.Fatalf("seenAuth=%v, want retry from revoked-tok to valid-tok", seenAuth)
	}
}
