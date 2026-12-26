package main

import (
	"encoding/binary"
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
