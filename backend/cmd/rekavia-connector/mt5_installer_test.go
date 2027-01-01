//go:build windows

package main

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"ila/backend/internal/desktopconnector/store"
)

func TestUTF16LEDecodeAndCommonIniPreservesEncryptedWebRequest(t *testing.T) {
	sample := "[Common]\r\nLogin=680526\r\nServer=FTTrading-Server\r\n\r\n" +
		"[Experts]\r\nAllowDllImport=0\r\nEnabled=0\r\nWebRequest=1\r\n" +
		"WebRequestUrl=A9A0CAE3061D60BE30CAE621F63906049188B9CFFF1648A633\r\n"

	encoded := encodeUTF16LEBOM(sample)
	decoded := decodeTextAuto(encoded)

	login, server, enabled := parseCommonIni(decoded)
	if login != "680526" || server != "FTTrading-Server" || enabled {
		t.Fatalf("unexpected parseCommonIni: login=%q server=%q enabled=%v", login, server, enabled)
	}

	updated := ensureCommonIniExpertsEnabled(decoded)
	login2, server2, enabled2 := parseCommonIni(updated)
	if login2 != "680526" || server2 != "FTTrading-Server" || !enabled2 {
		t.Fatalf("expected enabled=true after update: login=%q server=%q enabled=%v", login2, server2, enabled2)
	}
	if !strings.Contains(updated, "WebRequestUrl=A9A0CAE3061D60BE30CAE621F63906049188B9CFFF1648A633") {
		t.Fatalf("encrypted WebRequestUrl was modified or dropped:\n%s", updated)
	}
	if !strings.Contains(updated, "Account=0") || !strings.Contains(updated, "Profile=0") {
		t.Fatalf("expected Account=0 and Profile=0 in [Experts]:\n%s", updated)
	}
}

func TestExtractSymbolFromChart(t *testing.T) {
	raw := encodeUTF16LEBOM("<chart>\r\nid=13399\r\nsymbol=XAUUSD.raw\r\nperiod_size=15\r\n</chart>\r\n")
	if got := extractSymbolFromChart(decodeTextAuto(raw)); got != "XAUUSD.raw" {
		t.Fatalf("want XAUUSD.raw, got %q", got)
	}
}

func TestParseBridgeRequestSecurityBoundary(t *testing.T) {
	valid := "POST\nhttps://ilatrading.com\n/api/v1/connector/heartbeat\nrkv_secret_token_1234\ndev-1\nMT5-680526\n5000\n{\"login\":680526}"
	req, err := parseBridgeRequest([]byte(valid), "ilatrading.com")
	if err != nil {
		t.Fatalf("expected valid bridge request, got err: %v", err)
	}
	if req.Method != "POST" || req.DeviceName != "MT5-680526" || req.TimeoutMS != 5000 {
		t.Fatalf("unexpected parsed request: %+v", req)
	}
	if req.BaseURL != "https://api.ilatrading.com" {
		t.Fatalf("expected legacy host to be rewritten to https://api.ilatrading.com, got %q", req.BaseURL)
	}

	localRaw := "POST\nhttp://127.0.0.1:8080\n/api/v1/connector/heartbeat\nrkv_secret_token_1234\ndev-1\nMT5-680526\n5000\n{}"
	localReq, err := parseBridgeRequest([]byte(localRaw), "ilatrading.com")
	if err != nil {
		t.Fatalf("expected local bridge request to succeed, got err: %v", err)
	}
	if localReq.BaseURL != "http://127.0.0.1:8080" {
		t.Fatalf("local host should stay untouched, got %q", localReq.BaseURL)
	}

	cases := []struct {
		name string
		raw  string
	}{
		{"untrusted host", "POST\nhttps://evil.example\n/api/v1/connector/heartbeat\nrkv_secret_token_1234\ndev\nMT5\n5000\n{}"},
		{"plain http remote", "POST\nhttp://rekavia.com\n/api/v1/connector/heartbeat\nrkv_secret_token_1234\ndev\nMT5\n5000\n{}"},
		{"non connector path", "GET\nhttps://rekavia.com\n/api/v1/accounts\nrkv_secret_token_1234\ndev\nMT5\n5000\n"},
		{"path traversal", "GET\nhttps://rekavia.com\n/api/v1/connector/../accounts\nrkv_secret_token_1234\ndev\nMT5\n5000\n"},
		{"disallowed method", "DELETE\nhttps://rekavia.com\n/api/v1/connector/heartbeat\nrkv_secret_token_1234\ndev\nMT5\n5000\n{}"},
	}
	for _, tc := range cases {
		if _, err := parseBridgeRequest([]byte(tc.raw), "rekavia.com"); err == nil {
			t.Fatalf("case %q should be rejected", tc.name)
		}
	}
}

func TestUpsertPermanentMT5ChartCreatesAndUpdatesIdempotently(t *testing.T) {
	tmp := t.TempDir()
	profileDir := filepath.Join(tmp, "MQL5", "Profiles", "Charts", "Default")
	if err := os.MkdirAll(profileDir, 0o755); err != nil {
		t.Fatal(err)
	}
	// Buat 2 chart milik pengguna yang tidak boleh disentuh.
	_ = os.WriteFile(filepath.Join(profileDir, "chart01.chr"), encodeUTF16LEBOM("<chart>\r\nsymbol=XAUUSD\r\n</chart>\r\n"), 0o644)
	_ = os.WriteFile(filepath.Join(profileDir, "chart02.chr"), encodeUTF16LEBOM("<chart>\r\nsymbol=EURUSD\r\n</chart>\r\n"), 0o644)
	_ = os.WriteFile(filepath.Join(profileDir, "order.wnd"), encodeUTF16LEBOM("chart01.chr\r\nchart02.chr\r\n"), 0o644)

	// Pasang pertama kali -> harus membuat chart03.chr dan menambahkannya ke order.wnd.
	if err := upsertPermanentMT5Chart(tmp, "Default", "XAUUSD", "rkv_tok_awal_1234", "https://ilatrading.com", 778899); err != nil {
		t.Fatalf("first upsert failed: %v", err)
	}
	c3Raw, err := os.ReadFile(filepath.Join(profileDir, "chart03.chr"))
	if err != nil {
		t.Fatalf("expected chart03.chr to be created: %v", err)
	}
	c3 := decodeTextAuto(c3Raw)
	if !strings.Contains(c3, "name=ILAConnector") || !strings.Contains(c3, "InpConnectorToken=rkv_tok_awal_1234") || !strings.Contains(c3, "expertmode=1") {
		t.Fatalf("chart03.chr missing expected expert block:\n%s", c3)
	}
	if strings.Contains(c3, "\r\r\n") {
		t.Fatalf("chart03.chr must not contain double CR (\\r\\r\\n)")
	}
	ordRaw, _ := os.ReadFile(filepath.Join(profileDir, "order.wnd"))
	if !strings.Contains(decodeTextAuto(ordRaw), "chart03.chr") {
		t.Fatalf("order.wnd missing chart03.chr: %s", decodeTextAuto(ordRaw))
	}

	// Pasang ulang dengan token baru -> harus memperbarui chart03.chr, BUKAN membuat chart04.chr.
	if err := upsertPermanentMT5Chart(tmp, "Default", "XAUUSD", "rkv_tok_baru_9999", "https://ilatrading.com", 778899); err != nil {
		t.Fatalf("second upsert failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(profileDir, "chart04.chr")); err == nil {
		t.Fatalf("re-install must not create duplicate chart04.chr")
	}
	c3UpdatedRaw, _ := os.ReadFile(filepath.Join(profileDir, "chart03.chr"))
	c3Updated := decodeTextAuto(c3UpdatedRaw)
	if !strings.Contains(c3Updated, "InpConnectorToken=rkv_tok_baru_9999") || strings.Contains(c3Updated, "rkv_tok_awal_1234") {
		t.Fatalf("chart03.chr was not updated with new token:\n%s", c3Updated)
	}
	if strings.Contains(c3Updated, "\r\r\n") {
		t.Fatalf("updated chart03.chr must not contain double CR (\\r\\r\\n) that breaks MT5 <expert> parser")
	}
}

func TestParseCommonIniProfile(t *testing.T) {
	ini := "[Common]\r\nLogin=680526\r\n[Charts]\r\nProfileLast=MyProfile\r\n"
	if got := parseCommonIniProfile(ini); got != "MyProfile" {
		t.Fatalf("want MyProfile, got %q", got)
	}
}

func TestDownloadMT5CompiledEASendsBearerAuth(t *testing.T) {
	fakeEX5 := bytes.Repeat([]byte{0x45, 0x58, 0x35, 0x00}, 1500)
	var gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		if gotAuth != "Bearer rkv_test_token_123456" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(fakeEX5)
	}))
	defer srv.Close()

	dst := filepath.Join(t.TempDir(), "RekaviaConnector.ex5")
	if err := downloadMT5CompiledEA(context.Background(), srv.URL, "rkv_test_token_123456", dst); err != nil {
		t.Fatalf("expected download to succeed with valid token, got: %v", err)
	}
	if gotAuth != "Bearer rkv_test_token_123456" {
		t.Fatalf("expected Authorization Bearer header, got %q", gotAuth)
	}
	saved, err := os.ReadFile(dst)
	if err != nil {
		t.Fatalf("read saved ea: %v", err)
	}
	if !bytes.Equal(saved, fakeEX5) {
		t.Fatalf("saved binary size mismatch: got %d want %d", len(saved), len(fakeEX5))
	}

	err = downloadMT5CompiledEA(context.Background(), srv.URL, "wrong_token", filepath.Join(t.TempDir(), "fail.ex5"))
	if err == nil || !strings.Contains(err.Error(), "HTTP 401") {
		t.Fatalf("expected HTTP 401 error for invalid token, got: %v", err)
	}
}

func TestDetectMT5ChartSymbolUsesActiveProfileAndOrderWnd(t *testing.T) {
	tmp := t.TempDir()
	customDir := filepath.Join(tmp, "MQL5", "Profiles", "Charts", "FTTrading")
	if err := os.MkdirAll(customDir, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(customDir, "chart01.chr"), encodeUTF16LEBOM("<chart>\r\nsymbol=EURUSDm\r\n</chart>\r\n"), 0o644)
	_ = os.WriteFile(filepath.Join(customDir, "chart02.chr"), encodeUTF16LEBOM("<chart>\r\nsymbol=XAUUSDm\r\n</chart>\r\n"), 0o644)
	// order.wnd menaruh chart02.chr di urutan pertama -> harus terpilih XAUUSDm.
	_ = os.WriteFile(filepath.Join(customDir, "order.wnd"), encodeUTF16LEBOM("chart02.chr\r\nchart01.chr\r\n"), 0o644)

	if got := detectMT5ChartSymbol(tmp, "FTTrading"); got != "XAUUSDm" {
		t.Fatalf("want XAUUSDm from active profile order.wnd, got %q", got)
	}
	// Jika profil aktif kosong, fallback ke Default lalu EURUSD.
	if got := detectMT5ChartSymbol(tmp, "Kosong"); got != "EURUSD" {
		t.Fatalf("want fallback EURUSD when no charts exist, got %q", got)
	}
}

func TestAutoLaunchConfiguredMT5DeduplicatesAndSkipsRunning(t *testing.T) {
	dirA := t.TempDir()
	dirB := t.TempDir()
	dirC := t.TempDir()
	exeA := filepath.Join(dirA, "terminal64.exe")
	exeB := filepath.Join(dirB, "terminal64.exe")
	exeC := filepath.Join(dirC, "terminal64.exe")
	_ = os.WriteFile(exeA, []byte("exe"), 0o644)
	_ = os.WriteFile(exeB, []byte("exe"), 0o644)
	_ = os.WriteFile(exeC, []byte("exe"), 0o644)

	running := map[string][]uint32{
		strings.ToLower(filepath.Clean(exeB)): {4242},
	}
	var launched []string
	n := autoLaunchConfiguredMT5([]store.MT5AutoLaunchEntry{
		{AccountID: "acc-1", InstallDir: dirA, Enabled: true},
		{AccountID: "acc-2", InstallDir: dirA, Enabled: true},  // duplikat path -> skip
		{AccountID: "acc-3", InstallDir: dirB, Enabled: true},  // sudah running -> skip
		{AccountID: "acc-4", InstallDir: dirC, Enabled: false}, // toggle OFF -> skip
	}, running, func(exePath, _ string, _ bool) error {
		launched = append(launched, exePath)
		return nil
	})
	if n != 1 || len(launched) != 1 || launched[0] != exeA {
		t.Fatalf("launched=%v (n=%d), want only [%s]", launched, n, exeA)
	}
}

func TestUpsertPermanentMT4ChartAndDetectSymbolAndAutoLaunch(t *testing.T) {
	tmp := t.TempDir()
	profDir := filepath.Join(tmp, "profiles", "default")
	histDir := filepath.Join(tmp, "history", "Exness-Real15")
	if err := os.MkdirAll(profDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(histDir, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(histDir, "XAUUSDm15.hst"), []byte("hst"), 0o644)

	if got := detectMT4ChartSymbol(tmp, "default"); got != "XAUUSDm" {
		t.Fatalf("detectMT4ChartSymbol = %q, want XAUUSDm", got)
	}

	if err := upsertPermanentMT4Chart(tmp, "default", "XAUUSDm", "rkv_mt4_tok_1234", "https://api.ilatrading.com", 554433); err != nil {
		t.Fatalf("upsertPermanentMT4Chart first: %v", err)
	}
	raw, err := os.ReadFile(filepath.Join(profDir, "chart01.chr"))
	if err != nil {
		t.Fatalf("read chart01.chr: %v", err)
	}
	if isUTF16LEBytes(raw) {
		t.Fatalf("MT4 chart01.chr harus 8-bit/ANSI, bukan UTF-16LE")
	}
	txt := string(raw)
	if !strings.Contains(txt, "symbol=XAUUSDm") || !strings.Contains(txt, "name=ILAConnector") || !strings.Contains(txt, "flags=337") || !strings.Contains(txt, "InpConnectorToken=rkv_mt4_tok_1234") {
		t.Fatalf("chart01.chr MT4 tidak sesuai:\n%s", txt)
	}

	// Pasang ulang dengan token baru -> idempoten (update chart01.chr).
	if err := upsertPermanentMT4Chart(tmp, "default", "XAUUSDm", "rkv_mt4_tok_9999", "https://api.ilatrading.com", 554433); err != nil {
		t.Fatalf("upsertPermanentMT4Chart second: %v", err)
	}
	raw2, _ := os.ReadFile(filepath.Join(profDir, "chart01.chr"))
	if !strings.Contains(string(raw2), "InpConnectorToken=rkv_mt4_tok_9999") {
		t.Fatalf("token chart01.chr tidak diperbarui:\n%s", string(raw2))
	}

	// Pastikan common.ini MT4 menyalakan AllowLiveTrading=1 tanpa merusak encoding ANSI.
	ini := ensureCommonIniExpertsEnabledForPlatform("[Common]\r\nLogin=123\r\n[Experts]\r\nEnabled=0\r\n", true)
	if !strings.Contains(ini, "Enabled=1") || !strings.Contains(ini, "AllowLiveTrading=1") {
		t.Fatalf("common.ini MT4 tidak sesuai:\n%s", ini)
	}

	// Auto-launch MT4 menjalankan terminal.exe (bukan terminal64.exe).
	exe4 := filepath.Join(tmp, "terminal.exe")
	_ = os.WriteFile(exe4, []byte("exe4"), 0o644)
	var launched []string
	n := autoLaunchConfiguredMT5([]store.MT5AutoLaunchEntry{
		{AccountID: "acc-mt4", Platform: "mt4", InstallDir: tmp, Enabled: true},
	}, map[string][]uint32{}, func(exePath, _ string, _ bool) error {
		launched = append(launched, exePath)
		return nil
	})
	if n != 1 || len(launched) != 1 || launched[0] != exe4 {
		t.Fatalf("autoLaunch MT4 = %v (n=%d), want [%s]", launched, n, exe4)
	}
}

func TestMT5ServerSwitchSkipsStaleChartsAndSelfHealsExistingEA(t *testing.T) {
	tmp := t.TempDir()
	profileDir := filepath.Join(tmp, "MQL5", "Profiles", "Charts", "Default")
	if err := os.MkdirAll(profileDir, 0o755); err != nil {
		t.Fatal(err)
	}
	// Simulasi terminal pernah dipakai akun Cent (Exness-MT5Real20) lalu pindah ke Standard (Exness-MT5Trial8).
	if err := os.MkdirAll(filepath.Join(tmp, "bases", "Exness-MT5Real20", "history", "ETHUSDc"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(tmp, "bases", "Exness-MT5Trial8", "history", "XAUUSD"), 0o755); err != nil {
		t.Fatal(err)
	}
	// Tab chart lama dari akun Cent + tab baru dari Standard; order.wnd memakai format "SYMBOL,TF".
	_ = os.WriteFile(filepath.Join(profileDir, "chart01.chr"), encodeUTF16LEBOM("<chart>\r\nsymbol=ETHUSDc\r\n</chart>\r\n"), 0o644)
	_ = os.WriteFile(filepath.Join(profileDir, "chart02.chr"), encodeUTF16LEBOM("<chart>\r\nsymbol=XAUUSD\r\n</chart>\r\n"), 0o644)
	_ = os.WriteFile(filepath.Join(profileDir, "order.wnd"), encodeUTF16LEBOM("ETHUSDc,M5\r\nXAUUSD,M5\r\n"), 0o644)

	if got := detectMT5ChartSymbolForServer(tmp, "Default", "Exness-MT5Trial8"); got != "XAUUSD" {
		t.Fatalf("server Standard harus memilih XAUUSD (skip ETHUSDc), dapat %q", got)
	}
	if got := detectMT5ChartSymbolForServer(tmp, "Default", "Exness-MT5Real20"); got != "ETHUSDc" {
		t.Fatalf("server Cent harus memilih ETHUSDc, dapat %q", got)
	}

	// Kasus self-heal: sebelumnya EA sudah terpasang permanen di ETHUSDc, lalu user pindah ke Exness-MT5Trial8.
	if err := upsertPermanentMT5ChartForServer(tmp, "Default", "Exness-MT5Real20", "ETHUSDc", "rkv_tok_cent", "https://api.ilatrading.com", 112233); err != nil {
		t.Fatalf("upsert awal Cent: %v", err)
	}
	if err := upsertPermanentMT5ChartForServer(tmp, "Default", "Exness-MT5Trial8", "XAUUSD", "rkv_tok_std", "https://api.ilatrading.com", 112233); err != nil {
		t.Fatalf("upsert ulang Standard: %v", err)
	}
	raw, err := os.ReadFile(filepath.Join(profileDir, "chart03.chr"))
	if err != nil {
		t.Fatalf("baca chart03.chr: %v", err)
	}
	txt := decodeTextAuto(raw)
	if got := extractSymbolFromChart(txt); got != "XAUUSD" {
		t.Fatalf("chart EA permanen harus otomatis diperbaiki ke XAUUSD, dapat %q\n%s", got, txt)
	}
	if !strings.Contains(txt, "InpConnectorToken=rkv_tok_std") {
		t.Fatalf("token EA tidak ikut ter-update:\n%s", txt)
	}
}
