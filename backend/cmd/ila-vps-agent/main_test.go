package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf16"
)

func TestBuildStartupINIAndILASet(t *testing.T) {
	ini := buildStartupINI("12345\r\nInjected=1", "Pass!@#", "Exness-MT5Real12")
	if strings.Contains(ini, "Injected=1\r\n") && !strings.Contains(ini, "Login=12345Injected=1") {
		t.Fatalf("CRLF injection not sanitized: %q", ini)
	}
	if !strings.Contains(ini, "Server=Exness-MT5Real12\r\n") || !strings.Contains(ini, "Expert=ILAConnector\r\n") || !strings.Contains(ini, "KeepPrivate=0\r\n") {
		t.Fatalf("unexpected startup.ini: %q", ini)
	}

	set := buildILASet("tok_abc", "https://api.ilatrading.com", 998877)
	if !strings.Contains(set, "InpConnectorToken=tok_abc\r\n") || !strings.Contains(set, "InpMagicNumber=998877\r\n") {
		t.Fatalf("unexpected ila.set: %q", set)
	}
}

func TestClassifyMT5LogAndUTF16LE(t *testing.T) {
	cases := []struct {
		name string
		text string
		want string
	}{
		{"auth_failed", "Network\t'99999999': authorization on MetaQuotes-Demo failed (Invalid account)", "AUTH_FAILED"},
		{"marker_auth", "[ILA-MT5-STATUS] AUTH_FAILED", "AUTH_FAILED"},
		{"invalid_server", "Network\tserver not found for DemoX", "INVALID_SERVER"},
		{"no_access_points", "Network\tno access points for PTBPlutusTradebase-Triple", "INVALID_SERVER"},
		{"connected", "Network\t'12345678': authorized on Exness-MT5Real12 through Access Point", "CONNECTED"},
		{"booting", "Experts\texpert ILAConnector (EURUSD,M15) loaded successfully", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := classifyMT5Log(tc.text); got != tc.want {
				t.Fatalf("classifyMT5Log(%q) = %q, want %q", tc.text, got, tc.want)
			}
		})
	}

	src := "Network\t'99999': authorization failed (Invalid account)"
	u16 := utf16.Encode([]rune(src))
	raw := make([]byte, 2+len(u16)*2)
	raw[0], raw[1] = 0xFF, 0xFE
	for i, v := range u16 {
		binary.LittleEndian.PutUint16(raw[2+2*i:], v)
	}
	decoded := decodeUTF16LE(raw)
	if decoded != src {
		t.Fatalf("decodeUTF16LE mismatch: got %q want %q", decoded, src)
	}
	if classifyMT5Log(decoded) != "AUTH_FAILED" {
		t.Fatalf("expected AUTH_FAILED from decoded UTF-16LE")
	}
}

func TestClassifyBootTimeoutNeverReportsFakeRunning(t *testing.T) {
	// Container hidup tapi zero Network log (server tak ada di servers.dat) -> INVALID_SERVER, bukan RUNNING!
	silent := classifyBootTimeout("Terminal\tMetaTrader 5 x64 started\nStartup\tinitialized\n", true)
	if silent.Status != "FAILED" || silent.SlotStatus != "INVALID_SERVER" {
		t.Fatalf("silent boot timeout harus INVALID_SERVER, dapat %+v", silent)
	}

	// Ada aktivitas Network tapi tak kunjung authorized -> ERROR / CONNECT_TIMEOUT, bukan RUNNING.
	slow := classifyBootTimeout("Network\tconnecting to server...\n", true)
	if slow.Status != "FAILED" || slow.SlotStatus != "ERROR" || slow.ErrorCode != "CONNECT_TIMEOUT" {
		t.Fatalf("network timeout harus ERROR/CONNECT_TIMEOUT, dapat %+v", slow)
	}

	// Sudah authorized di log akhir -> DONE / RUNNING.
	ok := classifyBootTimeout("Network\t'100250': authorized on PTBPlutusTradebase-Triple through Access Point\n", true)
	if ok.Status != "DONE" || ok.SlotStatus != "RUNNING" {
		t.Fatalf("authorized harus DONE/RUNNING, dapat %+v", ok)
	}

	// Container mati sebelum authorized -> CONTAINER_EXITED.
	dead := classifyBootTimeout("Terminal\tstarting\n", false)
	if dead.Status != "FAILED" || dead.ErrorCode != "CONTAINER_EXITED" {
		t.Fatalf("container exited harus CONTAINER_EXITED, dapat %+v", dead)
	}
}

func TestArchiveTodayLogsPreventsStaleAuthFailed(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 26, 17, 25, 0, 0, time.UTC)
	logsDir := filepath.Join(dir, "Logs")
	if err := os.MkdirAll(logsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	staleLog := filepath.Join(logsDir, "20261226.log")
	if err := os.WriteFile(staleLog, []byte("Invalid account"), 0o644); err != nil {
		t.Fatal(err)
	}

	archiveTodayLogs(dir, now)

	if _, err := os.Stat(staleLog); !os.IsNotExist(err) {
		t.Fatalf("expected stale daily log to be archived away, got err=%v", err)
	}
	archived := filepath.Join(logsDir, "20261226.prev-1798305900.log")
	if _, err := os.Stat(archived); err != nil {
		t.Fatalf("expected archived log at %s, got err=%v", archived, err)
	}
}

func TestSyncMT5EAUpdatesHostAndSlotsAndSkipsWhenMatching(t *testing.T) {
	payload := append([]byte("EX5BIN\x00\x01"), bytes.Repeat([]byte("A"), 5000)...)
	sum := sha256.Sum256(payload)
	wantHash := hex.EncodeToString(sum[:])

	downloads := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/connectors/latest":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": true,
				"data": map[string]any{
					"mt5_ea": map[string]any{
						"version": "1.30",
						"sha256":  wantHash,
					},
				},
			})
		case "/api/v1/vps-agent/ea/mt5":
			if r.Header.Get("Authorization") != "Bearer vps-node-secret" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			downloads++
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(payload)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	dataDir := t.TempDir()
	slotExperts := filepath.Join(dataDir, "slots", "slot-1", "MQL5", "Experts")
	if err := os.MkdirAll(slotExperts, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(slotExperts, "ILAConnector.ex5"), []byte("old-binary"), 0o644); err != nil {
		t.Fatal(err)
	}

	a := &agent{
		cfg: agentConfig{
			APIBaseURL: srv.URL,
			NodeToken:  "vps-node-secret",
			DataDir:    dataDir,
		},
		http:   srv.Client(),
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}

	updatedHost, updatedSlots, ver, err := a.syncMT5EA(context.Background())
	if err != nil {
		t.Fatalf("first syncMT5EA error: %v", err)
	}
	if !updatedHost || updatedSlots != 1 || ver != "1.30" || downloads != 1 {
		t.Fatalf("unexpected first sync: host=%v slots=%d ver=%q downloads=%d", updatedHost, updatedSlots, ver, downloads)
	}
	if !fileMatchesSHA256(filepath.Join(dataDir, "ea", "ILAConnector.ex5"), wantHash) {
		t.Fatalf("host EA hash mismatch")
	}
	if !fileMatchesSHA256(filepath.Join(slotExperts, "ILAConnector.ex5"), wantHash) {
		t.Fatalf("slot EA hash mismatch")
	}

	// Siklus kedua: SHA-256 sudah cocok, tidak boleh download ulang.
	updatedHost, updatedSlots, _, err = a.syncMT5EA(context.Background())
	if err != nil {
		t.Fatalf("second syncMT5EA error: %v", err)
	}
	if updatedHost || updatedSlots != 0 || downloads != 1 {
		t.Fatalf("expected no-op second sync, got host=%v slots=%d downloads=%d", updatedHost, updatedSlots, downloads)
	}
}
