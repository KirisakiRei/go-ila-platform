//go:build windows

package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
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
	u.discoverMT5 = func() MT5DiscoverResult { return MT5DiscoverResult{OK: true} }
	st := u.CheckAndDownload(context.Background())
	if st.Status != "ready" {
		t.Fatalf("status=%q err=%q, want ready", st.Status, st.Error)
	}
	if len(seenAuth) != 2 || seenAuth[0] != "Bearer revoked-tok" || seenAuth[1] != "Bearer valid-tok" {
		t.Fatalf("seenAuth=%v, want retry from revoked-tok to valid-tok", seenAuth)
	}
}

func TestDesktopUpdaterAutoSyncsMT5EAWithPresetTokenFallback(t *testing.T) {
	oldEA := bytes.Repeat([]byte{0x45, 0x58, 0x35, 0x01}, 1200)
	newEA := bytes.Repeat([]byte{0x45, 0x58, 0x35, 0x23}, 1400)
	sum := sha256.Sum256(newEA)
	wantHash := hex.EncodeToString(sum[:])

	termDir := t.TempDir()
	expertsDir := filepath.Join(termDir, "MQL5", "Experts")
	presetsDir := filepath.Join(termDir, "MQL5", "Presets")
	chartsDir := filepath.Join(termDir, "MQL5", "Profiles", "Charts", "Default")
	if err := os.MkdirAll(expertsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(presetsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(chartsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	eaPath := filepath.Join(expertsDir, "RekaviaConnector.ex5")
	if err := os.WriteFile(eaPath, oldEA, 0o644); err != nil {
		t.Fatal(err)
	}
	presetContent := "; ILA Platform MT5 Auto Config\r\nInpConnectorToken=rkv_mt5_only_token_1234\r\nInpServerURL=https://rekavia.com\r\n"
	if err := os.WriteFile(filepath.Join(presetsDir, "Rekavia_acc01.set"), encodeUTF16LEBOM(presetContent), 0o600); err != nil {
		t.Fatal(err)
	}
	chartPath := filepath.Join(chartsDir, "chart09.chr")
	chartContent := "<chart>\r\nsymbol=XAUUSD\r\n<expert>\r\nname=RekaviaConnector\r\npath=Experts\\RekaviaConnector.ex5\r\nexpertmode=1\r\n<inputs>\r\nInpConnectorToken=rkv_mt5_only_token_1234\r\nInpServerURL=https://rekavia.com\r\nInpMagicNumber=536633295\r\n</inputs>\r\n</expert>\r\n</chart>\r\n"
	if err := os.WriteFile(chartPath, encodeUTF16LEBOM(chartContent), 0o600); err != nil {
		t.Fatal(err)
	}

	var eaDownloads int
	var gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/connectors/latest":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": map[string]any{
					"desktop_win": map[string]any{
						"version": desktopAppVersion,
					},
					"mt5_ea": map[string]any{
						"version":      "1.23",
						"sha256":       wantHash,
						"size_bytes":   len(newEA),
						"download_url": "/api/v1/connectors/downloads/mt5-ea",
					},
				},
			})
		case "/api/v1/connectors/downloads/mt5-ea":
			eaDownloads++
			gotAuth = r.Header.Get("Authorization")
			if gotAuth != "Bearer rkv_mt5_only_token_1234" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			_, _ = w.Write(newEA)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	// Simulasi user MT5-only: vault desktop kosong (tokensProvider mengembalikan nil).
	u := newDesktopUpdater(t.TempDir(), srv.URL, nil, func() []string { return nil }, nil)
	u.discoverMT5 = func() MT5DiscoverResult {
		return MT5DiscoverResult{
			OK: true,
			Terminals: []MT5TerminalInfo{{
				Name:        "Eightcap MT5",
				DataDir:     termDir,
				EAInstalled: true,
			}},
		}
	}

	st := u.CheckAndDownload(context.Background())
	if st.Status != "up_to_date" {
		t.Fatalf("status=%q err=%q, want up_to_date", st.Status, st.Error)
	}
	if eaDownloads != 1 {
		t.Fatalf("eaDownloads=%d, want 1", eaDownloads)
	}
	if gotAuth != "Bearer rkv_mt5_only_token_1234" {
		t.Fatalf("gotAuth=%q, want preset token", gotAuth)
	}
	ilaPath := filepath.Join(expertsDir, "ILAConnector.ex5")
	if !fileMatchesSHA256(ilaPath, wantHash) {
		t.Fatalf("ILAConnector.ex5 on disk was not written with expected sha256")
	}
	if _, err := os.Stat(eaPath); !os.IsNotExist(err) {
		t.Fatalf("legacy RekaviaConnector.ex5 should be removed after migration")
	}
	rawChart, err := os.ReadFile(chartPath)
	if err != nil {
		t.Fatal(err)
	}
	gotChart := decodeTextAuto(rawChart)
	if !strings.Contains(gotChart, "name=ILAConnector") ||
		!strings.Contains(gotChart, `path=Experts\ILAConnector.ex5`) ||
		!strings.Contains(gotChart, "InpServerURL=https://api.ilatrading.com") ||
		!strings.Contains(gotChart, "InpConnectorToken=rkv_mt5_only_token_1234") ||
		!strings.Contains(gotChart, "InpMagicNumber=536633295") {
		t.Fatalf("chart was not cleanly migrated: %s", gotChart)
	}
	rawNewPreset, err := os.ReadFile(filepath.Join(presetsDir, "ILA_acc01.set"))
	if err != nil {
		t.Fatalf("expected migrated ILA_acc01.set preset: %v", err)
	}
	if !strings.Contains(decodeTextAuto(rawNewPreset), "InpServerURL=https://api.ilatrading.com") {
		t.Fatalf("migrated preset still points to old domain")
	}

	// Pengecekan kedua tidak boleh mengunduh ulang karena SHA-256 & migrasi sudah selesai.
	_ = u.CheckAndDownload(context.Background())
	if eaDownloads != 1 {
		t.Fatalf("eaDownloads=%d after second check, want still 1", eaDownloads)
	}
}
