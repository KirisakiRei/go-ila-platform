//go:build windows

package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"
	"unicode/utf16"
	"unsafe"
)

var (
	modKernel32MT5            = syscall.NewLazyDLL("kernel32.dll")
	procCreateToolhelp32Snap  = modKernel32MT5.NewProc("CreateToolhelp32Snapshot")
	procProcess32FirstW       = modKernel32MT5.NewProc("Process32FirstW")
	procProcess32NextW        = modKernel32MT5.NewProc("Process32NextW")
	procOpenProcessMT5        = modKernel32MT5.NewProc("OpenProcess")
	procQueryFullProcImgNameW = modKernel32MT5.NewProc("QueryFullProcessImageNameW")
	procCloseHandleMT5        = modKernel32MT5.NewProc("CloseHandle")

	procEnumWindowsMT5        = modUser32.NewProc("EnumWindows")
	procGetWindowThreadProcID = modUser32.NewProc("GetWindowThreadProcessId")
	procIsWindowVisibleMT5    = modUser32.NewProc("IsWindowVisible")
	procPostMessageWMT5       = modUser32.NewProc("PostMessageW")
)

const (
	th32csSnapProcess       = 0x00000002
	processQueryLimitedInfo = 0x1000
	wmCloseMT5              = 0x0010
	invalidHandleValueMT5   = ^uintptr(0)
)

type processEntry32W struct {
	dwSize              uint32
	cntUsage            uint32
	th32ProcessID       uint32
	th32DefaultHeapID   uintptr
	th32ModuleID        uint32
	cntThreads          uint32
	th32ParentProcessID uint32
	pcPriClassBase      int32
	dwFlags             uint32
	szExeFile           [260]uint16
}

type MT5TerminalInfo struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	InstallDir     string `json:"install_dir"`
	DataDir        string `json:"data_dir"`
	Portable       bool   `json:"portable"`
	Login          string `json:"login"`
	Server         string `json:"server"`
	HasLogin       bool   `json:"has_login"`
	ExpertsEnabled bool   `json:"experts_enabled"`
	EAInstalled    bool   `json:"ea_installed"`
	Running        bool   `json:"running"`
	DefaultSymbol  string `json:"default_symbol"`
}

type MT5DiscoverResult struct {
	OK        bool              `json:"ok"`
	Terminals []MT5TerminalInfo `json:"terminals"`
	Error     string            `json:"error,omitempty"`
}

type MT5InstallPayload struct {
	DataDir        string `json:"data_dir"`
	InstallDir     string `json:"install_dir"`
	Portable       bool   `json:"portable"`
	AccountID      string `json:"account_id"`
	AccountLabel   string `json:"account_label"`
	ConnectorToken string `json:"connector_token"`
	MagicNumber    int64  `json:"magic_number"`
	ServerURL      string `json:"server_url"`
	RestartMT5     *bool  `json:"restart_mt5,omitempty"`
}

type MT5InstallResult struct {
	OK         bool   `json:"ok"`
	Error      string `json:"error,omitempty"`
	BrokerName string `json:"broker_name,omitempty"`
	Login      string `json:"login,omitempty"`
	Server     string `json:"server,omitempty"`
	HasLogin   bool   `json:"has_login"`
	Symbol     string `json:"symbol,omitempty"`
	Restarted  bool   `json:"restarted"`
	PresetFile string `json:"preset_file,omitempty"`
	Message    string `json:"message,omitempty"`
}

// DiscoverMT5Terminals memindai semua instalasi MetaTrader 5 standar di Windows
// dari %APPDATA%\MetaQuotes\Terminal\*.
func DiscoverMT5Terminals() MT5DiscoverResult {
	appData := strings.TrimSpace(os.Getenv("APPDATA"))
	if appData == "" {
		home, _ := os.UserHomeDir()
		appData = filepath.Join(home, "AppData", "Roaming")
	}
	base := filepath.Join(appData, "MetaQuotes", "Terminal")
	entries, err := os.ReadDir(base)
	if err != nil {
		return MT5DiscoverResult{OK: true, Terminals: []MT5TerminalInfo{}}
	}

	runningByExe := findRunningMT5Processes()
	terminals := make([]MT5TerminalInfo, 0, len(entries))

	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		name := entry.Name()
		lower := strings.ToLower(name)
		if lower == "common" || lower == "community" || lower == "help" {
			continue
		}
		dataDir := filepath.Join(base, name)
		originRaw, err := os.ReadFile(filepath.Join(dataDir, "origin.txt"))
		if err != nil {
			continue
		}
		installDir := strings.TrimSpace(decodeTextAuto(originRaw))
		if installDir == "" {
			continue
		}
		exePath := filepath.Join(installDir, "terminal64.exe")
		if info, err := os.Stat(exePath); err != nil || info.IsDir() {
			continue
		}

		term := buildMT5TerminalInfo(name, installDir, dataDir, false, runningByExe)
		terminals = append(terminals, term)
	}

	sort.Slice(terminals, func(i, j int) bool {
		// Prioritaskan terminal yang sedang berjalan atau sudah login.
		if terminals[i].Running != terminals[j].Running {
			return terminals[i].Running
		}
		if terminals[i].HasLogin != terminals[j].HasLogin {
			return terminals[i].HasLogin
		}
		return terminals[i].Name < terminals[j].Name
	})

	return MT5DiscoverResult{OK: true, Terminals: terminals}
}

func InspectMT5Portable(dir string) (*MT5TerminalInfo, error) {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return nil, errors.New("folder MT5 kosong")
	}
	exePath := filepath.Join(dir, "terminal64.exe")
	if info, err := os.Stat(exePath); err != nil || info.IsDir() {
		return nil, errors.New("file terminal64.exe tidak ditemukan di folder tersebut")
	}
	runningByExe := findRunningMT5Processes()
	term := buildMT5TerminalInfo("portable:"+strings.ToLower(dir), dir, dir, true, runningByExe)
	return &term, nil
}

func buildMT5TerminalInfo(id, installDir, dataDir string, portable bool, runningByExe map[string][]uint32) MT5TerminalInfo {
	login, server, expertsEnabled := "", "", false
	if rawIni, err := os.ReadFile(filepath.Join(dataDir, "config", "common.ini")); err == nil {
		login, server, expertsEnabled = parseCommonIni(decodeTextAuto(rawIni))
	}

	eaPath := filepath.Join(dataDir, "MQL5", "Experts", "RekaviaConnector.ex5")
	_, eaErr := os.Stat(eaPath)

	exeNorm := strings.ToLower(filepath.Clean(filepath.Join(installDir, "terminal64.exe")))
	running := len(runningByExe[exeNorm]) > 0

	label := filepath.Base(filepath.Clean(installDir))
	if label == "" || label == "." {
		label = "MetaTrader 5"
	}

	return MT5TerminalInfo{
		ID:             id,
		Name:           label,
		InstallDir:     installDir,
		DataDir:        dataDir,
		Portable:       portable,
		Login:          login,
		Server:         server,
		HasLogin:       login != "" && login != "0",
		ExpertsEnabled: expertsEnabled,
		EAInstalled:    eaErr == nil,
		Running:        running,
		DefaultSymbol:  detectMT5ChartSymbol(dataDir),
	}
}

// BrowseMT5Folder membuka dialog pilih folder native Windows untuk mencari MT5 portable.
func BrowseMT5Folder() (string, bool, error) {
	psScript := `Add-Type -AssemblyName System.Windows.Forms; ` +
		`$d = New-Object System.Windows.Forms.FolderBrowserDialog; ` +
		`$d.Description = 'Pilih folder instalasi MetaTrader 5 (yang berisi terminal64.exe)'; ` +
		`$d.ShowNewFolderButton = $false; ` +
		`if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }`

	cmd := exec.Command("powershell.exe", "-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", psScript)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cmd.Output()
	if err != nil {
		return "", false, fmt.Errorf("gagal membuka pemilih folder: %w", err)
	}
	chosen := strings.TrimSpace(string(out))
	if chosen == "" {
		return "", true, nil
	}
	return chosen, false, nil
}

// InstallMT5EA mengunduh RekaviaConnector.ex5, menulis preset .set dan startup config,
// mengaktifkan Algo Trading pada common.ini tanpa menyentuh WebRequestUrl terenkripsi,
// lalu membuka ulang MetaTrader 5 dengan EA sudah menempel di chart.
func InstallMT5EA(ctx context.Context, req MT5InstallPayload, allowedHost string) MT5InstallResult {
	installDir := strings.TrimSpace(req.InstallDir)
	dataDir := strings.TrimSpace(req.DataDir)
	if dataDir == "" {
		dataDir = installDir
	}
	if installDir == "" || dataDir == "" {
		return MT5InstallResult{OK: false, Error: "Folder MetaTrader 5 belum dipilih."}
	}
	exePath := filepath.Join(installDir, "terminal64.exe")
	if info, err := os.Stat(exePath); err != nil || info.IsDir() {
		return MT5InstallResult{OK: false, Error: "File terminal64.exe tidak ditemukan di " + installDir}
	}
	token := strings.TrimSpace(req.ConnectorToken)
	if len(token) < 10 {
		return MT5InstallResult{OK: false, Error: "Token konektor MT5 kosong atau tidak valid."}
	}
	serverURL := strings.TrimRight(strings.TrimSpace(req.ServerURL), "/")
	if serverURL == "" {
		serverURL = "https://rekavia.com"
	}
	if !isTrustedConnectorHost(serverURL, allowedHost) {
		return MT5InstallResult{OK: false, Error: "URL server tidak tepercaya."}
	}

	// 1. Unduh RekaviaConnector.ex5 terbaru ke MQL5\Experts\
	expertsDir := filepath.Join(dataDir, "MQL5", "Experts")
	if err := os.MkdirAll(expertsDir, 0o755); err != nil {
		return MT5InstallResult{OK: false, Error: "Gagal membuat folder MQL5\\Experts: " + err.Error()}
	}
	eaDst := filepath.Join(expertsDir, "RekaviaConnector.ex5")
	if err := downloadMT5CompiledEA(ctx, serverURL+"/api/v1/connectors/downloads/mt5-ea", eaDst); err != nil {
		return MT5InstallResult{OK: false, Error: err.Error()}
	}

	// 2. Tulis preset .set ke MQL5\Presets\
	presetsDir := filepath.Join(dataDir, "MQL5", "Presets")
	if err := os.MkdirAll(presetsDir, 0o755); err != nil {
		return MT5InstallResult{OK: false, Error: "Gagal membuat folder MQL5\\Presets: " + err.Error()}
	}
	shortID := sanitizeMT5ShortID(req.AccountID)
	presetName := "Rekavia_" + shortID + ".set"
	presetPath := filepath.Join(presetsDir, presetName)
	setContent := fmt.Sprintf(
		"; ILA Platform MT5 Auto Config (%s)\r\n"+
			"InpConnectorToken=%s\r\n"+
			"InpServerURL=%s\r\n"+
			"InpMagicNumber=%d\r\n"+
			"InpMaxJitterMs=1500\r\n"+
			"InpAllowCustomPrefixSuffix=true\r\n"+
			"InpAutoLocalBridge=true\r\n",
		strings.TrimSpace(req.AccountLabel),
		token,
		serverURL,
		req.MagicNumber,
	)
	if err := os.WriteFile(presetPath, encodeUTF16LEBOM(setContent), 0o600); err != nil {
		return MT5InstallResult{OK: false, Error: "Gagal menulis file preset .set: " + err.Error()}
	}

	// 3. Pilih simbol chart yang pasti valid di broker ini.
	symbol := detectMT5ChartSymbol(dataDir)

	// 4. Tulis startup config MT5.
	configDir := filepath.Join(dataDir, "config")
	if err := os.MkdirAll(configDir, 0o755); err != nil {
		return MT5InstallResult{OK: false, Error: "Gagal menyiapkan folder config MT5: " + err.Error()}
	}
	startupIniPath := filepath.Join(configDir, "rekavia_autostart.ini")
	startupContent := fmt.Sprintf(
		"[Experts]\r\n"+
			"Enabled=1\r\n"+
			"AllowLiveTrading=1\r\n"+
			"AllowDllImport=0\r\n\r\n"+
			"[StartUp]\r\n"+
			"Expert=RekaviaConnector\r\n"+
			"ExpertParameters=%s\r\n"+
			"Symbol=%s\r\n"+
			"Period=H1\r\n",
		presetName,
		symbol,
	)
	if err := os.WriteFile(startupIniPath, encodeUTF16LEBOM(startupContent), 0o600); err != nil {
		return MT5InstallResult{OK: false, Error: "Gagal menulis startup config MT5: " + err.Error()}
	}

	// Baca info login sebelum restart.
	login, server := "", ""
	commonIniPath := filepath.Join(configDir, "common.ini")
	if rawCommon, err := os.ReadFile(commonIniPath); err == nil {
		login, server, _ = parseCommonIni(decodeTextAuto(rawCommon))
	}

	shouldRestart := true
	if req.RestartMT5 != nil {
		shouldRestart = *req.RestartMT5
	}

	restarted := false
	if shouldRestart {
		// 5. Tutup MT5 secara halus (WM_CLOSE) jika sedang berjalan agar tidak menimpa common.ini.
		exeNorm := strings.ToLower(filepath.Clean(exePath))
		if pids := findRunningMT5Processes()[exeNorm]; len(pids) > 0 {
			if !gracefulCloseProcesses(pids, 8*time.Second) {
				return MT5InstallResult{
					OK:    false,
					Error: "MetaTrader 5 tidak merespons penutupan otomatis. Tutup MT5 secara manual lalu klik Pasang lagi.",
				}
			}
			// Beri jeda singkat agar MT5 selesai flush file config ke disk.
			time.Sleep(400 * time.Millisecond)
		}

		// 6. Pastikan Algo Trading aktif pada common.ini tanpa merusak baris lain (termasuk WebRequestUrl hex).
		if rawCommon, err := os.ReadFile(commonIniPath); err == nil {
			updated := ensureCommonIniExpertsEnabled(decodeTextAuto(rawCommon))
			_ = os.WriteFile(commonIniPath, encodeUTF16LEBOM(updated), 0o644)
			login, server, _ = parseCommonIni(updated)
		}

		// 7. Jalankan ulang MT5 dengan /config agar chart & EA langsung aktif.
		args := []string{"/config:" + startupIniPath}
		if req.Portable {
			args = append([]string{"/portable"}, args...)
		}
		cmd := exec.Command(exePath, args...)
		cmd.Dir = installDir
		if err := cmd.Start(); err != nil {
			return MT5InstallResult{OK: false, Error: "EA sudah dipasang, tapi gagal membuka MetaTrader 5: " + err.Error()}
		}
		restarted = true
	}

	brokerName := filepath.Base(filepath.Clean(installDir))
	hasLogin := login != "" && login != "0"
	msg := "EA terpasang dan MetaTrader 5 dibuka ulang dengan Algo Trading aktif."
	if !hasLogin {
		msg = "EA terpasang dan MT5 dibuka. Silakan login ke akun broker di MT5 agar koneksi menjadi hijau."
	}

	return MT5InstallResult{
		OK:         true,
		BrokerName: brokerName,
		Login:      login,
		Server:     server,
		HasLogin:   hasLogin,
		Symbol:     symbol,
		Restarted:  restarted,
		PresetFile: presetName,
		Message:    msg,
	}
}

func downloadMT5CompiledEA(ctx context.Context, downloadURL, dstPath string) error {
	reqCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, downloadURL, nil)
	if err != nil {
		return fmt.Errorf("URL unduhan EA tidak valid: %w", err)
	}
	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("gagal mengunduh file EA dari server: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("server mengembalikan HTTP %d saat mengunduh EA", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return fmt.Errorf("gagal membaca file EA: %w", err)
	}
	if len(data) < 4096 {
		return errors.New("file EA yang diunduh terlalu kecil atau belum tersedia")
	}
	// Pastikan yang diunduh adalah binary .ex5, bukan teks sumber .mq5 atau halaman HTML.
	head := strings.TrimSpace(string(data[:minInt(len(data), 128)]))
	if strings.HasPrefix(head, "//+") || strings.HasPrefix(strings.ToLower(head), "<!doctype") || strings.HasPrefix(strings.ToLower(head), "<html") {
		return errors.New("file binary RekaviaConnector.ex5 belum tersedia di server (masih berupa source .mq5)")
	}

	tmp := dstPath + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return fmt.Errorf("gagal menyimpan file EA: %w", err)
	}
	if err := os.Rename(tmp, dstPath); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("gagal mengganti file EA: %w", err)
	}
	return nil
}

func detectMT5ChartSymbol(dataDir string) string {
	chartsDir := filepath.Join(dataDir, "MQL5", "Profiles", "Charts", "Default")
	entries, err := os.ReadDir(chartsDir)
	if err != nil {
		return "EURUSD"
	}
	var names []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(strings.ToLower(e.Name()), ".chr") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	for _, n := range names {
		raw, err := os.ReadFile(filepath.Join(chartsDir, n))
		if err != nil {
			continue
		}
		if len(raw) > 2048 {
			raw = raw[:2048]
		}
		if sym := extractSymbolFromChart(decodeTextAuto(raw)); sym != "" {
			return sym
		}
	}
	return "EURUSD"
}

func extractSymbolFromChart(content string) string {
	for _, line := range strings.Split(content, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(strings.ToLower(line), "symbol=") {
			sym := strings.TrimSpace(line[len("symbol="):])
			if sym != "" && len(sym) <= 32 {
				return sym
			}
		}
	}
	return ""
}

func parseCommonIni(content string) (login, server string, expertsEnabled bool) {
	section := ""
	for _, rawLine := range strings.Split(content, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, ";") || strings.HasPrefix(line, "#") {
			continue
		}
		if strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]") {
			section = strings.ToLower(strings.TrimSpace(line[1 : len(line)-1]))
			continue
		}
		eq := strings.IndexByte(line, '=')
		if eq <= 0 {
			continue
		}
		k := strings.ToLower(strings.TrimSpace(line[:eq]))
		v := strings.TrimSpace(line[eq+1:])
		switch section {
		case "common":
			if k == "login" {
				login = v
			} else if k == "server" {
				server = v
			}
		case "experts":
			if k == "enabled" {
				expertsEnabled = v == "1" || strings.EqualFold(v, "true")
			}
		}
	}
	return login, server, expertsEnabled
}

// ensureCommonIniExpertsEnabled menyalakan Enabled=1 pada section [Experts]
// sambil mempertahankan seluruh baris lain (termasuk WebRequestUrl terenkripsi) utuh.
func ensureCommonIniExpertsEnabled(content string) string {
	normalized := strings.ReplaceAll(content, "\r\n", "\n")
	lines := strings.Split(normalized, "\n")
	out := make([]string, 0, len(lines)+4)

	inExperts := false
	foundExperts := false
	wroteEnabled := false

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]") {
			if inExperts && !wroteEnabled {
				out = append(out, "Enabled=1")
				wroteEnabled = true
			}
			sec := strings.ToLower(strings.TrimSpace(trimmed[1 : len(trimmed)-1]))
			inExperts = sec == "experts"
			if inExperts {
				foundExperts = true
			}
			out = append(out, line)
			continue
		}
		if inExperts {
			eq := strings.IndexByte(trimmed, '=')
			if eq > 0 && strings.EqualFold(strings.TrimSpace(trimmed[:eq]), "enabled") {
				out = append(out, "Enabled=1")
				wroteEnabled = true
				continue
			}
		}
		out = append(out, line)
	}

	if inExperts && !wroteEnabled {
		out = append(out, "Enabled=1")
	} else if !foundExperts {
		if len(out) > 0 && strings.TrimSpace(out[len(out)-1]) != "" {
			out = append(out, "")
		}
		out = append(out, "[Experts]", "Enabled=1")
	}

	return strings.Join(out, "\r\n")
}

func decodeTextAuto(raw []byte) string {
	if len(raw) >= 2 && raw[0] == 0xFF && raw[1] == 0xFE {
		return decodeUTF16LE(raw[2:])
	}
	if len(raw) >= 3 && raw[0] == 0xEF && raw[1] == 0xBB && raw[2] == 0xBF {
		return string(raw[3:])
	}
	// Deteksi UTF-16LE tanpa BOM (banyak byte 0x00 pada posisi ganjil).
	if len(raw) >= 4 && len(raw)%2 == 0 {
		nullOdd := 0
		sample := minInt(len(raw), 64)
		for i := 1; i < sample; i += 2 {
			if raw[i] == 0 {
				nullOdd++
			}
		}
		if nullOdd >= sample/4 {
			return decodeUTF16LE(raw)
		}
	}
	return string(raw)
}

func decodeUTF16LE(b []byte) string {
	n := len(b) / 2
	u16 := make([]uint16, n)
	for i := 0; i < n; i++ {
		u16[i] = binary.LittleEndian.Uint16(b[i*2 : i*2+2])
	}
	return string(utf16.Decode(u16))
}

func encodeUTF16LEBOM(s string) []byte {
	u16 := utf16.Encode([]rune(s))
	var buf bytes.Buffer
	buf.Grow(2 + len(u16)*2)
	buf.Write([]byte{0xFF, 0xFE})
	for _, v := range u16 {
		var pair [2]byte
		binary.LittleEndian.PutUint16(pair[:], v)
		buf.Write(pair[:])
	}
	return buf.Bytes()
}

func sanitizeMT5ShortID(accountID string) string {
	var b strings.Builder
	for _, r := range accountID {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			if b.Len() >= 8 {
				break
			}
		}
	}
	if b.Len() == 0 {
		return "default"
	}
	return b.String()
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

// findRunningMT5Processes memetakan path lengkap terminal64.exe (lowercase) -> daftar PID.
func findRunningMT5Processes() map[string][]uint32 {
	out := make(map[string][]uint32)
	snap, _, _ := procCreateToolhelp32Snap.Call(th32csSnapProcess, 0)
	if snap == 0 || snap == invalidHandleValueMT5 {
		return out
	}
	defer procCloseHandleMT5.Call(snap)

	var pe processEntry32W
	pe.dwSize = uint32(unsafe.Sizeof(pe))
	r, _, _ := procProcess32FirstW.Call(snap, uintptr(unsafe.Pointer(&pe)))
	for r != 0 {
		exeName := strings.ToLower(syscall.UTF16ToString(pe.szExeFile[:]))
		if exeName == "terminal64.exe" {
			if fullPath := queryProcessImagePath(pe.th32ProcessID); fullPath != "" {
				norm := strings.ToLower(filepath.Clean(fullPath))
				out[norm] = append(out[norm], pe.th32ProcessID)
			}
		}
		r, _, _ = procProcess32NextW.Call(snap, uintptr(unsafe.Pointer(&pe)))
	}
	return out
}

func queryProcessImagePath(pid uint32) string {
	h, _, _ := procOpenProcessMT5.Call(processQueryLimitedInfo, 0, uintptr(pid))
	if h == 0 {
		return ""
	}
	defer procCloseHandleMT5.Call(h)

	buf := make([]uint16, 1024)
	size := uint32(len(buf))
	r, _, _ := procQueryFullProcImgNameW.Call(h, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&size)))
	if r == 0 || size == 0 {
		return ""
	}
	return syscall.UTF16ToString(buf[:size])
}

func gracefulCloseProcesses(pids []uint32, timeout time.Duration) bool {
	targetSet := make(map[uint32]struct{}, len(pids))
	for _, pid := range pids {
		targetSet[pid] = struct{}{}
	}

	cb := syscall.NewCallback(func(hwnd uintptr, lParam uintptr) uintptr {
		var wpid uint32
		procGetWindowThreadProcID.Call(hwnd, uintptr(unsafe.Pointer(&wpid)))
		if _, ok := targetSet[wpid]; ok {
			vis, _, _ := procIsWindowVisibleMT5.Call(hwnd)
			if vis != 0 {
				procPostMessageWMT5.Call(hwnd, wmCloseMT5, 0, 0)
			}
		}
		return 1
	})
	procEnumWindowsMT5.Call(cb, 0)

	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if !anyProcessAlive(pids) {
			return true
		}
		time.Sleep(250 * time.Millisecond)
	}
	return !anyProcessAlive(pids)
}

func anyProcessAlive(pids []uint32) bool {
	snap, _, _ := procCreateToolhelp32Snap.Call(th32csSnapProcess, 0)
	if snap == 0 || snap == invalidHandleValueMT5 {
		return false
	}
	defer procCloseHandleMT5.Call(snap)

	set := make(map[uint32]struct{}, len(pids))
	for _, pid := range pids {
		set[pid] = struct{}{}
	}
	var pe processEntry32W
	pe.dwSize = uint32(unsafe.Sizeof(pe))
	r, _, _ := procProcess32FirstW.Call(snap, uintptr(unsafe.Pointer(&pe)))
	for r != 0 {
		if _, ok := set[pe.th32ProcessID]; ok {
			return true
		}
		r, _, _ = procProcess32NextW.Call(snap, uintptr(unsafe.Pointer(&pe)))
	}
	return false
}
