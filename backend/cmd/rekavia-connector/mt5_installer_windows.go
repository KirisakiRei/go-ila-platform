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

	"ila/backend/internal/desktopconnector/store"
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
	swShowMinNoActive       = 7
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
	Platform       string `json:"platform,omitempty"` // "mt5" | "mt4"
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
	Platform       string `json:"platform,omitempty"` // "mt5" (default) | "mt4"
	DataDir        string `json:"data_dir"`
	InstallDir     string `json:"install_dir"`
	Portable       bool   `json:"portable"`
	AccountID      string `json:"account_id"`
	AccountLabel   string `json:"account_label"`
	ConnectorToken string `json:"connector_token"`
	MagicNumber    int64  `json:"magic_number"`
	ServerURL      string `json:"server_url"`
	RestartMT5     *bool  `json:"restart_mt5,omitempty"`
	AutoLaunch     *bool  `json:"auto_launch,omitempty"`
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

func normalizeMetaTraderPlatform(raw string) string {
	if strings.EqualFold(strings.TrimSpace(raw), "mt4") {
		return "mt4"
	}
	return "mt5"
}

func metaTraderExeName(platform string) string {
	if normalizeMetaTraderPlatform(platform) == "mt4" {
		return "terminal.exe"
	}
	return "terminal64.exe"
}

func metaTraderDisplayName(platform string) string {
	if normalizeMetaTraderPlatform(platform) == "mt4" {
		return "MetaTrader 4"
	}
	return "MetaTrader 5"
}

// DiscoverMT5Terminals memindai semua instalasi MetaTrader 5 standar di Windows.
func DiscoverMT5Terminals() MT5DiscoverResult {
	return DiscoverMetaTraderTerminals("mt5")
}

// DiscoverMT4Terminals memindai semua instalasi MetaTrader 4 standar di Windows.
func DiscoverMT4Terminals() MT5DiscoverResult {
	return DiscoverMetaTraderTerminals("mt4")
}

// DiscoverMetaTraderTerminals memindai semua instalasi MetaTrader (MT5/MT4) standar di Windows
// dari %APPDATA%\MetaQuotes\Terminal\*.
func DiscoverMetaTraderTerminals(platform string) MT5DiscoverResult {
	plat := normalizeMetaTraderPlatform(platform)
	exeName := metaTraderExeName(plat)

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

	runningByExe, _ := findRunningMetaTraderProcesses(exeName)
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
		exePath := filepath.Join(installDir, exeName)
		if info, err := os.Stat(exePath); err != nil || info.IsDir() {
			continue
		}
		// Pastikan instalasi MT5 yang juga menyimpan file lain tidak salah masuk ke daftar MT4.
		if plat == "mt4" {
			if info64, err64 := os.Stat(filepath.Join(installDir, "terminal64.exe")); err64 == nil && !info64.IsDir() {
				continue
			}
		}

		term := buildMetaTraderTerminalInfo(plat, name, installDir, dataDir, false, runningByExe)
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
	return InspectMetaTraderPortable(dir, "mt5")
}

func InspectMT4Portable(dir string) (*MT5TerminalInfo, error) {
	return InspectMetaTraderPortable(dir, "mt4")
}

func InspectMetaTraderPortable(dir, platform string) (*MT5TerminalInfo, error) {
	plat := normalizeMetaTraderPlatform(platform)
	exeName := metaTraderExeName(plat)
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return nil, fmt.Errorf("folder %s kosong", strings.ToUpper(plat))
	}
	exePath := filepath.Join(dir, exeName)
	if info, err := os.Stat(exePath); err != nil || info.IsDir() {
		return nil, fmt.Errorf("file %s tidak ditemukan di folder tersebut", exeName)
	}
	if plat == "mt4" {
		if info64, err64 := os.Stat(filepath.Join(dir, "terminal64.exe")); err64 == nil && !info64.IsDir() {
			return nil, errors.New("folder tersebut berisi terminal64.exe (MetaTrader 5), bukan MetaTrader 4")
		}
	}
	runningByExe, _ := findRunningMetaTraderProcesses(exeName)
	term := buildMetaTraderTerminalInfo(plat, "portable:"+plat+":"+strings.ToLower(dir), dir, dir, true, runningByExe)
	return &term, nil
}

func buildMetaTraderTerminalInfo(platform, id, installDir, dataDir string, portable bool, runningByExe map[string][]uint32) MT5TerminalInfo {
	plat := normalizeMetaTraderPlatform(platform)
	exeName := metaTraderExeName(plat)

	login, server, expertsEnabled := "", "", false
	profileName := "Default"
	if rawIni, err := os.ReadFile(filepath.Join(dataDir, "config", "common.ini")); err == nil {
		decodedIni := decodeTextAuto(rawIni)
		login, server, expertsEnabled = parseCommonIni(decodedIni)
		if p := parseCommonIniProfile(decodedIni); p != "" {
			profileName = p
		}
	}

	eaInstalled := false
	if plat == "mt4" {
		_, err4 := os.Stat(filepath.Join(dataDir, "MQL4", "Experts", "ILAConnector.ex4"))
		eaInstalled = err4 == nil
	} else {
		_, eaErrNew := os.Stat(filepath.Join(dataDir, "MQL5", "Experts", "ILAConnector.ex5"))
		_, eaErrOld := os.Stat(filepath.Join(dataDir, "MQL5", "Experts", "RekaviaConnector.ex5"))
		eaInstalled = eaErrNew == nil || eaErrOld == nil
	}

	exeNorm := strings.ToLower(filepath.Clean(filepath.Join(installDir, exeName)))
	running := len(runningByExe[exeNorm]) > 0

	label := filepath.Base(filepath.Clean(installDir))
	if label == "" || label == "." {
		label = metaTraderDisplayName(plat)
	}

	defaultSym := detectMT5ChartSymbolForServer(dataDir, profileName, server)
	if plat == "mt4" {
		defaultSym = detectMT4ChartSymbolForServer(dataDir, profileName, server)
	}

	return MT5TerminalInfo{
		ID:             id,
		Platform:       plat,
		Name:           label,
		InstallDir:     installDir,
		DataDir:        dataDir,
		Portable:       portable,
		Login:          login,
		Server:         server,
		HasLogin:       login != "" && login != "0",
		ExpertsEnabled: expertsEnabled,
		EAInstalled:    eaInstalled,
		Running:        running,
		DefaultSymbol:  defaultSym,
	}
}

// BrowseMT5Folder membuka dialog pilih folder native Windows untuk mencari MT5 portable.
func BrowseMT5Folder() (string, bool, error) {
	return BrowseMetaTraderFolder("mt5")
}

// BrowseMT4Folder membuka dialog pilih folder native Windows untuk mencari MT4 portable.
func BrowseMT4Folder() (string, bool, error) {
	return BrowseMetaTraderFolder("mt4")
}

func BrowseMetaTraderFolder(platform string) (string, bool, error) {
	plat := normalizeMetaTraderPlatform(platform)
	desc := fmt.Sprintf("Pilih folder instalasi %s (yang berisi %s)", metaTraderDisplayName(plat), metaTraderExeName(plat))
	psScript := `Add-Type -AssemblyName System.Windows.Forms; ` +
		`$d = New-Object System.Windows.Forms.FolderBrowserDialog; ` +
		`$d.Description = '` + desc + `'; ` +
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

// InstallMT5EA mempertahankan kompatibilitas pemanggil lama untuk memasang EA MT5.
func InstallMT5EA(ctx context.Context, req MT5InstallPayload, allowedHost string) MT5InstallResult {
	req.Platform = normalizeMetaTraderPlatform(req.Platform)
	return InstallMetaTraderEA(ctx, req, allowedHost)
}

// InstallMetaTraderEA mengunduh ILAConnector (.ex5/.ex4), menulis preset .set dan profil chart,
// mengaktifkan Algo Trading pada common.ini tanpa merusak WebRequestUrl terenkripsi,
// lalu membuka ulang MetaTrader (MT5 atau MT4) dengan EA sudah menempel permanen di chart.
func InstallMetaTraderEA(ctx context.Context, req MT5InstallPayload, allowedHost string) MT5InstallResult {
	plat := normalizeMetaTraderPlatform(req.Platform)
	isMT4 := plat == "mt4"
	termDisplay := metaTraderDisplayName(plat)
	exeName := metaTraderExeName(plat)
	mqlRoot := "MQL5"
	eaFileName := "ILAConnector.ex5"
	eaArtifact := "mt5-ea"
	if isMT4 {
		mqlRoot = "MQL4"
		eaFileName = "ILAConnector.ex4"
		eaArtifact = "mt4-ea"
	}

	installDir := strings.TrimSpace(req.InstallDir)
	dataDir := strings.TrimSpace(req.DataDir)
	if dataDir == "" {
		dataDir = installDir
	}
	if installDir == "" || dataDir == "" {
		return MT5InstallResult{OK: false, Error: "Folder " + termDisplay + " belum dipilih."}
	}
	exePath := filepath.Join(installDir, exeName)
	if info, err := os.Stat(exePath); err != nil || info.IsDir() {
		return MT5InstallResult{OK: false, Error: "File " + exeName + " tidak ditemukan di " + installDir}
	}
	token := strings.TrimSpace(req.ConnectorToken)
	if len(token) < 10 {
		return MT5InstallResult{OK: false, Error: "Token konektor " + strings.ToUpper(plat) + " kosong atau tidak valid."}
	}
	serverURL := strings.TrimRight(strings.TrimSpace(req.ServerURL), "/")
	trimmedServer := strings.TrimRight(strings.TrimSpace(serverURL), "/")
	if trimmedServer == "" ||
		strings.EqualFold(trimmedServer, "https://ilatrading.com") ||
		strings.EqualFold(trimmedServer, "https://www.ilatrading.com") ||
		strings.EqualFold(trimmedServer, "https://app.ilatrading.com") {
		serverURL = "https://api.ilatrading.com"
	}
	if !isTrustedConnectorHost(serverURL, allowedHost) {
		return MT5InstallResult{OK: false, Error: "URL server tidak tepercaya."}
	}

	// 1. Unduh EA terkompilasi ke berkas staging terlebih dahulu agar jika gagal, terminal tidak ditutup sia-sia.
	expertsDir := filepath.Join(dataDir, mqlRoot, "Experts")
	if err := os.MkdirAll(expertsDir, 0o755); err != nil {
		return MT5InstallResult{OK: false, Error: "Gagal menyiapkan folder " + mqlRoot + "\\Experts. Pastikan izin folder " + termDisplay + " tidak dibatasi lalu coba lagi."}
	}
	eaDst := filepath.Join(expertsDir, eaFileName)
	eaStage := eaDst + ".stage"
	defer os.Remove(eaStage)
	if err := downloadCompiledMetaTraderEA(ctx, serverURL+"/api/v1/connectors/downloads/"+eaArtifact, token, eaStage, eaFileName); err != nil {
		if strings.Contains(err.Error(), "HTTP 401") {
			return MT5InstallResult{OK: false, Error: "Token konektor tidak valid atau kedaluwarsa. Muat ulang halaman akun lalu coba lagi."}
		}
		if strings.Contains(err.Error(), "belum tersedia di server") {
			return MT5InstallResult{OK: false, Error: err.Error()}
		}
		return MT5InstallResult{OK: false, Error: "Gagal mengunduh berkas EA dari server ILA Platform. Periksa koneksi internet lalu coba lagi."}
	}

	// 2. Siapkan folder preset & config dan baca info login/profil aktif sebelum restart.
	presetsDir := filepath.Join(dataDir, mqlRoot, "Presets")
	if err := os.MkdirAll(presetsDir, 0o755); err != nil {
		return MT5InstallResult{OK: false, Error: "Gagal menyiapkan folder " + mqlRoot + "\\Presets. Pastikan izin folder " + termDisplay + " tidak dibatasi lalu coba lagi."}
	}
	shortID := sanitizeMT5ShortID(req.AccountID)
	presetName := "ILA_" + shortID + ".set"
	presetPath := filepath.Join(presetsDir, presetName)
	setContent := fmt.Sprintf(
		"; ILA Platform %s Auto Config (%s)\r\n"+
			"InpConnectorToken=%s\r\n"+
			"InpServerURL=%s\r\n"+
			"InpMagicNumber=%d\r\n"+
			"InpMaxJitterMs=1500\r\n"+
			"InpAllowCustomPrefixSuffix=true\r\n"+
			"InpAutoLocalBridge=true\r\n",
		strings.ToUpper(plat),
		strings.TrimSpace(req.AccountLabel),
		token,
		serverURL,
		req.MagicNumber,
	)

	configDir := filepath.Join(dataDir, "config")
	if err := os.MkdirAll(configDir, 0o755); err != nil {
		return MT5InstallResult{OK: false, Error: "Gagal menyiapkan folder konfigurasi " + termDisplay + ". Pastikan izin folder tidak dibatasi lalu coba lagi."}
	}
	login, server, profileName := "", "", "Default"
	commonIniPath := filepath.Join(configDir, "common.ini")
	if rawCommon, err := os.ReadFile(commonIniPath); err == nil {
		decoded := decodeTextAuto(rawCommon)
		login, server, _ = parseCommonIni(decoded)
		if p := parseCommonIniProfile(decoded); p != "" {
			profileName = p
		}
	}

	shouldRestart := true
	if req.RestartMT5 != nil {
		shouldRestart = *req.RestartMT5
	}

	commitEAAndPreset := func() error {
		if err := os.Rename(eaStage, eaDst); err != nil {
			rawEA, readErr := os.ReadFile(eaStage)
			if readErr != nil {
				return errors.New("Gagal menyiapkan berkas EA sementara. Silakan coba pasang ulang.")
			}
			if wErr := os.WriteFile(eaDst, rawEA, 0o644); wErr != nil {
				return errors.New("Gagal memasang berkas " + eaFileName + ". Tutup " + termDisplay + " atau periksa antivirus lalu coba lagi.")
			}
			_ = os.Remove(eaStage)
		}
		presetBytes := encodeUTF16LEBOM(setContent)
		if isMT4 {
			presetBytes = []byte(setContent)
		}
		if err := os.WriteFile(presetPath, presetBytes, 0o600); err != nil {
			return errors.New("Gagal menulis berkas konfigurasi preset " + strings.ToUpper(plat) + ". Periksa izin folder lalu coba lagi.")
		}
		return nil
	}

	upsertChart := func(sym string) error {
		if isMT4 {
			return upsertPermanentMT4ChartForServer(dataDir, profileName, server, sym, token, serverURL, req.MagicNumber)
		}
		return upsertPermanentMT5ChartForServer(dataDir, profileName, server, sym, token, serverURL, req.MagicNumber)
	}

	detectSymbol := func() string {
		if isMT4 {
			return detectMT4ChartSymbolForServer(dataDir, profileName, server)
		}
		return detectMT5ChartSymbolForServer(dataDir, profileName, server)
	}

	restarted := false
	symbol := ""
	if shouldRestart {
		// 3. Tutup terminal secara halus (WM_CLOSE) sebelum menimpa EA, common.ini, & profil chart.
		exeNorm := strings.ToLower(filepath.Clean(exePath))
		runningByExe, unreadableTerm := findRunningMetaTraderProcesses(exeName)
		if pids := runningByExe[exeNorm]; len(pids) > 0 {
			if !gracefulCloseProcesses(pids, 8*time.Second) {
				return MT5InstallResult{
					OK:    false,
					Error: termDisplay + " tidak merespons penutupan otomatis. Tutup " + termDisplay + " secara manual lalu klik Pasang lagi.",
				}
			}
			time.Sleep(800 * time.Millisecond)
		} else if unreadableTerm > 0 {
			return MT5InstallResult{
				OK:    false,
				Error: termDisplay + " masih berjalan (kemungkinan dibuka sebagai Administrator). Tutup " + termDisplay + " secara manual lalu klik Pasang lagi.",
			}
		}

		// 4. Pasang berkas EA dan preset .set saat terminal sudah benar-benar berhenti.
		if err := commitEAAndPreset(); err != nil {
			return MT5InstallResult{OK: false, Error: err.Error()}
		}

		// 5. Pastikan AutoTrading / Algo Trading aktif pada common.ini sambil menjaga encoding asli file.
		if rawCommon, err := os.ReadFile(commonIniPath); err == nil {
			updated := ensureCommonIniExpertsEnabledForPlatform(decodeTextAuto(rawCommon), isMT4)
			encoded := encodeUTF16LEBOM(updated)
			if isMT4 && !isUTF16LEBytes(rawCommon) {
				encoded = []byte(updated)
			}
			_ = os.WriteFile(commonIniPath, encoded, 0o644)
			login, server, _ = parseCommonIni(updated)
			if p := parseCommonIniProfile(updated); p != "" {
				profileName = p
			}
		}

		// 6. Pilih simbol chart yang valid di profil aktif setelah terminal selesai flush.
		symbol = detectSymbol()

		// 7. Sematkan EA secara permanen ke profil chart aktif.
		if err := upsertChart(symbol); err != nil {
			return MT5InstallResult{OK: false, Error: "Gagal memasang EA permanen ke profil chart " + termDisplay + ". Pastikan " + termDisplay + " sudah tertutup lalu coba lagi."}
		}

		// 8. Jalankan ulang terminal secara normal agar langsung memuat profil permanen.
		var args []string
		if req.Portable {
			args = append(args, "/portable")
		}
		cmd := exec.Command(exePath, args...)
		cmd.Dir = installDir
		if err := cmd.Start(); err != nil {
			return MT5InstallResult{OK: false, Error: "EA sudah terpasang, tetapi " + termDisplay + " gagal dibuka otomatis. Silakan buka " + termDisplay + " secara manual."}
		}
		restarted = true
	} else {
		if err := commitEAAndPreset(); err != nil {
			return MT5InstallResult{OK: false, Error: err.Error()}
		}
		symbol = detectSymbol()
		if err := upsertChart(symbol); err != nil {
			return MT5InstallResult{OK: false, Error: "Gagal memasang EA permanen ke profil chart " + termDisplay + ". Pastikan " + termDisplay + " sudah tertutup lalu coba lagi."}
		}
	}

	brokerName := filepath.Base(filepath.Clean(installDir))
	hasLogin := login != "" && login != "0"
	msg := "EA terpasang permanen di profil chart dan " + termDisplay + " dibuka ulang dengan AutoTrading aktif."
	if !hasLogin {
		msg = "EA terpasang permanen di " + termDisplay + ". Silakan login ke akun broker agar koneksi menjadi hijau."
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

func downloadMT5CompiledEA(ctx context.Context, downloadURL, bearerToken, dstPath string) error {
	return downloadCompiledMetaTraderEA(ctx, downloadURL, bearerToken, dstPath, "ILAConnector.ex5")
}

func downloadCompiledMetaTraderEA(ctx context.Context, downloadURL, bearerToken, dstPath, expectedFileName string) error {
	reqCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, downloadURL, nil)
	if err != nil {
		return fmt.Errorf("URL unduhan EA tidak valid: %w", err)
	}
	if tok := strings.TrimSpace(bearerToken); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("gagal mengunduh file EA dari server: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return fmt.Errorf("autentikasi ditolak (HTTP %d) saat mengunduh EA. Pastikan token konektor akun ini masih aktif lalu coba lagi", resp.StatusCode)
	}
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
	// Pastikan yang diunduh adalah binary terkompilasi (.ex5/.ex4), bukan source .mq5/.mq4 atau HTML.
	head := strings.TrimSpace(string(data[:minInt(len(data), 128)]))
	if strings.HasPrefix(head, "//+") || strings.HasPrefix(strings.ToLower(head), "<!doctype") || strings.HasPrefix(strings.ToLower(head), "<html") {
		return fmt.Errorf("file binary %s belum tersedia di server (masih berupa source code)", expectedFileName)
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

func detectMT4ChartSymbol(dataDir, profileName string) string {
	return detectMT4ChartSymbolForServer(dataDir, profileName, "")
}

func detectMT4ChartSymbolForServer(dataDir, profileName, activeServer string) string {
	candidates := make([]string, 0, 3)
	if p := strings.TrimSpace(profileName); p != "" && !strings.EqualFold(p, "Default") {
		candidates = append(candidates, p)
	}
	candidates = append(candidates, "default")
	candidates = append(candidates, "Default")

	serverSyms := collectMT4ServerSymbols(dataDir, activeServer)
	if len(serverSyms) > 0 {
		for _, prof := range candidates {
			chartsDir := filepath.Join(dataDir, "profiles", prof)
			if sym := detectSymbolInProfileDir(chartsDir, serverSyms); sym != "" {
				return sym
			}
		}
		if sym := pickPreferredSymbolFromMap(serverSyms); sym != "" {
			return sym
		}
	}

	for _, prof := range candidates {
		chartsDir := filepath.Join(dataDir, "profiles", prof)
		if sym := detectSymbolInProfileDir(chartsDir, nil); sym != "" {
			return sym
		}
	}
	if sym := detectSymbolFromMT4History(dataDir); sym != "" {
		return sym
	}
	return "EURUSD"
}

func collectMT4ServerSymbols(dataDir, activeServer string) map[string]string {
	srvWant := strings.TrimSpace(activeServer)
	if srvWant == "" {
		return nil
	}
	histDir := filepath.Join(dataDir, "history")
	servers, err := os.ReadDir(histDir)
	if err != nil {
		return nil
	}
	out := make(map[string]string)
	for _, srv := range servers {
		if !srv.IsDir() || !strings.EqualFold(srv.Name(), srvWant) {
			continue
		}
		entries, readErr := os.ReadDir(filepath.Join(histDir, srv.Name()))
		if readErr != nil {
			continue
		}
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(strings.ToLower(e.Name()), ".hst") {
				continue
			}
			base := strings.TrimSpace(strings.TrimRight(strings.TrimSuffix(e.Name(), filepath.Ext(e.Name())), "0123456789"))
			if len(base) >= 3 && len(base) <= 24 {
				upper := strings.ToUpper(base)
				if _, exists := out[upper]; !exists {
					out[upper] = base
				}
			}
		}
	}
	return out
}

func detectSymbolFromMT4History(dataDir string) string {
	histDir := filepath.Join(dataDir, "history")
	servers, err := os.ReadDir(histDir)
	if err != nil {
		return ""
	}
	seen := make(map[string]struct{})
	var allSyms []string
	for _, srv := range servers {
		if !srv.IsDir() {
			continue
		}
		entries, readErr := os.ReadDir(filepath.Join(histDir, srv.Name()))
		if readErr != nil {
			continue
		}
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(strings.ToLower(e.Name()), ".hst") {
				continue
			}
			base := strings.TrimSuffix(e.Name(), filepath.Ext(e.Name()))
			// File history MT4 berformat <SYMBOL><PERIOD>.hst (mis. EURUSD15.hst, XAUUSDm60.hst).
			base = strings.TrimRight(base, "0123456789")
			base = strings.TrimSpace(base)
			if len(base) >= 3 && len(base) <= 24 {
				if _, ok := seen[base]; !ok {
					seen[base] = struct{}{}
					allSyms = append(allSyms, base)
				}
			}
		}
	}
	return pickPreferredSymbol(allSyms)
}

func detectMT5ChartSymbol(dataDir, profileName string) string {
	return detectMT5ChartSymbolForServer(dataDir, profileName, "")
}

func detectMT5ChartSymbolForServer(dataDir, profileName, activeServer string) string {
	candidates := make([]string, 0, 2)
	if p := strings.TrimSpace(profileName); p != "" && !strings.EqualFold(p, "Default") {
		candidates = append(candidates, p)
	}
	candidates = append(candidates, "Default")

	// Prioritaskan simbol yang benar-benar ada pada folder server aktif di bases\<server>
	// agar terminal yang pernah dipakai gonta-ganti akun (mis. Cent -> Standard) tidak
	// menempelkan EA pada tab chart lama yang mati ("Waiting for update").
	serverSyms := collectMT5ServerSymbols(dataDir, activeServer)
	if len(serverSyms) > 0 {
		for _, prof := range candidates {
			chartsDir := filepath.Join(dataDir, "MQL5", "Profiles", "Charts", prof)
			if sym := detectSymbolInProfileDir(chartsDir, serverSyms); sym != "" {
				return sym
			}
		}
		if sym := pickPreferredSymbolFromMap(serverSyms); sym != "" {
			return sym
		}
	}

	for _, prof := range candidates {
		chartsDir := filepath.Join(dataDir, "MQL5", "Profiles", "Charts", prof)
		if sym := detectSymbolInProfileDir(chartsDir, nil); sym != "" {
			return sym
		}
	}
	// Fallback dinamis: pindai simbol broker yang benar-benar ada di folder bases/<server>/history atau ticks
	// agar akun Cent/suffix khusus (mis. EURUSDc, XAUUSDc) tidak nyangkut di chart "EURUSD" kosong.
	if sym := detectSymbolFromMT5Bases(dataDir); sym != "" {
		return sym
	}
	return "EURUSD"
}

func collectMT5ServerSymbols(dataDir, activeServer string) map[string]string {
	srvWant := strings.TrimSpace(activeServer)
	if srvWant == "" {
		return nil
	}
	basesDir := filepath.Join(dataDir, "bases")
	servers, err := os.ReadDir(basesDir)
	if err != nil {
		return nil
	}
	out := make(map[string]string)
	for _, srv := range servers {
		if !srv.IsDir() || !strings.EqualFold(srv.Name(), srvWant) {
			continue
		}
		for _, sub := range []string{"history", "ticks"} {
			entries, readErr := os.ReadDir(filepath.Join(basesDir, srv.Name(), sub))
			if readErr != nil {
				continue
			}
			for _, e := range entries {
				if !e.IsDir() {
					continue
				}
				name := strings.TrimSpace(e.Name())
				if len(name) >= 3 && len(name) <= 24 {
					upper := strings.ToUpper(name)
					if _, exists := out[upper]; !exists {
						out[upper] = name
					}
				}
			}
		}
	}
	return out
}

func pickPreferredSymbolFromMap(syms map[string]string) string {
	if len(syms) == 0 {
		return ""
	}
	list := make([]string, 0, len(syms))
	for _, v := range syms {
		list = append(list, v)
	}
	return pickPreferredSymbol(list)
}

func pickPreferredSymbol(allSyms []string) string {
	if len(allSyms) == 0 {
		return ""
	}
	sort.Strings(allSyms)
	// Prioritaskan simbol mayor/populer (termasuk bersuffix broker seperti EURUSDc, XAUUSDc, EURUSDm).
	for _, pref := range []string{"EURUSD", "XAUUSD", "GBPUSD", "USDJPY", "BTCUSD"} {
		for _, s := range allSyms {
			if strings.HasPrefix(strings.ToUpper(s), pref) {
				return s
			}
		}
	}
	return allSyms[0]
}

func detectSymbolFromMT5Bases(dataDir string) string {
	basesDir := filepath.Join(dataDir, "bases")
	servers, err := os.ReadDir(basesDir)
	if err != nil {
		return ""
	}
	var allSyms []string
	for _, srv := range servers {
		if !srv.IsDir() {
			continue
		}
		for _, sub := range []string{"history", "ticks"} {
			entries, readErr := os.ReadDir(filepath.Join(basesDir, srv.Name(), sub))
			if readErr != nil {
				continue
			}
			for _, e := range entries {
				if !e.IsDir() {
					continue
				}
				name := strings.TrimSpace(e.Name())
				if len(name) >= 3 && len(name) <= 24 {
					allSyms = append(allSyms, name)
				}
			}
		}
	}
	return pickPreferredSymbol(allSyms)
}

func detectSymbolInProfileDir(chartsDir string, validSymbols map[string]string) string {
	entries, err := os.ReadDir(chartsDir)
	if err != nil {
		return ""
	}
	available := make(map[string]string)
	var allNames []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(strings.ToLower(e.Name()), ".chr") {
			available[strings.ToLower(e.Name())] = e.Name()
			allNames = append(allNames, e.Name())
		}
	}
	sort.Strings(allNames)

	acceptSymbol := func(sym string) string {
		sym = strings.TrimSpace(sym)
		if sym == "" || len(sym) > 32 {
			return ""
		}
		if len(validSymbols) == 0 {
			return sym
		}
		if canonical, ok := validSymbols[strings.ToUpper(sym)]; ok {
			return canonical
		}
		return ""
	}

	// Prioritaskan chart yang aktif terdaftar di order.wnd (mendukung format nama file
	// "chart01.chr" maupun format MT4/MT5 "XAUUSD,M5").
	var ordered []string
	var orderSyms []string
	seen := make(map[string]bool)
	if rawOrder, err := os.ReadFile(filepath.Join(chartsDir, "order.wnd")); err == nil {
		for _, line := range strings.Split(strings.ReplaceAll(decodeTextAuto(rawOrder), "\r\n", "\n"), "\n") {
			rawLine := strings.TrimSpace(line)
			if rawLine == "" {
				continue
			}
			t := strings.ToLower(rawLine)
			if actual, ok := available[t]; ok && !seen[t] {
				ordered = append(ordered, actual)
				seen[t] = true
				continue
			}
			if comma := strings.IndexByte(rawLine, ','); comma > 0 {
				if sym := strings.TrimSpace(rawLine[:comma]); sym != "" {
					orderSyms = append(orderSyms, sym)
				}
			}
		}
	}
	for _, n := range allNames {
		if !seen[strings.ToLower(n)] {
			ordered = append(ordered, n)
		}
	}

	for _, n := range ordered {
		raw, err := os.ReadFile(filepath.Join(chartsDir, n))
		if err != nil {
			continue
		}
		if len(raw) > 2048 {
			raw = raw[:2048]
		}
		if sym := acceptSymbol(extractSymbolFromChart(decodeTextAuto(raw))); sym != "" {
			return sym
		}
	}
	for _, sym := range orderSyms {
		if okSym := acceptSymbol(sym); okSym != "" {
			return okSym
		}
	}
	return ""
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

func parseCommonIniProfile(content string) string {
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
		if section != "charts" {
			continue
		}
		eq := strings.IndexByte(line, '=')
		if eq <= 0 {
			continue
		}
		if strings.EqualFold(strings.TrimSpace(line[:eq]), "profilelast") {
			val := strings.TrimSpace(line[eq+1:])
			if val != "" && !strings.ContainsAny(val, `/\..`) {
				return val
			}
		}
	}
	return ""
}

func buildMT5ExpertBlock(token, serverURL string, magicNumber int64) string {
	return fmt.Sprintf(
		"<expert>\r\n"+
			"name=ILAConnector\r\n"+
			"path=Experts\\ILAConnector.ex5\r\n"+
			"expertmode=1\r\n"+
			"<inputs>\r\n"+
			"InpConnectorToken=%s\r\n"+
			"InpServerURL=%s\r\n"+
			"InpMagicNumber=%d\r\n"+
			"InpMaxJitterMs=1500\r\n"+
			"InpAllowCustomPrefixSuffix=true\r\n"+
			"InpAutoLocalBridge=true\r\n"+
			"</inputs>\r\n"+
			"</expert>",
		strings.TrimSpace(token),
		strings.TrimRight(strings.TrimSpace(serverURL), "/"),
		magicNumber,
	)
}

func buildPermanentMT5ChartContent(symbol, token, serverURL string, magicNumber int64) string {
	chartID := time.Now().UTC().UnixNano() / 100
	expertBlock := buildMT5ExpertBlock(token, serverURL, magicNumber)
	return fmt.Sprintf(
		"<chart>\r\n"+
			"id=%d\r\n"+
			"symbol=%s\r\n"+
			"period_type=1\r\n"+
			"period_size=1\r\n"+
			"scale=16\r\n"+
			"mode=1\r\n"+
			"grid=1\r\n"+
			"scroll=1\r\n"+
			"shift=1\r\n"+
			"shift_size=20.000000\r\n"+
			"ticker=1\r\n"+
			"bidline=1\r\n"+
			"tradelines=1\r\n"+
			"window_left=0\r\n"+
			"window_top=0\r\n"+
			"window_right=960\r\n"+
			"window_bottom=540\r\n"+
			"window_type=3\r\n"+
			"background_color=0\r\n"+
			"foreground_color=16777215\r\n"+
			"barup_color=65280\r\n"+
			"bardown_color=65280\r\n"+
			"bullcandle_color=0\r\n"+
			"bearcandle_color=16777215\r\n"+
			"chartline_color=65280\r\n"+
			"volumes_color=3329330\r\n"+
			"grid_color=10061943\r\n"+
			"bidline_color=10061943\r\n"+
			"askline_color=255\r\n"+
			"lastline_color=49152\r\n"+
			"stops_color=255\r\n"+
			"windows_total=1\r\n"+
			"<window>\r\n"+
			"height=100.000000\r\n"+
			"objects=0\r\n"+
			"<indicator>\r\n"+
			"name=Main\r\n"+
			"path=\r\n"+
			"apply=1\r\n"+
			"show_data=1\r\n"+
			"scale_inherit=0\r\n"+
			"scale_line=0\r\n"+
			"scale_line_percent=50\r\n"+
			"scale_line_value=0.000000\r\n"+
			"scale_fix_min=0\r\n"+
			"scale_fix_min_val=0.000000\r\n"+
			"scale_fix_max=0\r\n"+
			"scale_fix_max_val=0.000000\r\n"+
			"expertmode=0\r\n"+
			"fixed_height=-1\r\n"+
			"</indicator>\r\n"+
			"</window>\r\n"+
			"%s\r\n"+
			"</chart>\r\n",
		chartID,
		symbol,
		expertBlock,
	)
}

func replaceOrAppendExpertBlock(chartContent, expertBlock string) string {
	// Normalisasi kedua input ke LF murni sebelum digabung agar konversi akhir
	// ke CRLF tidak pernah menghasilkan \r\r\n yang membuat parser MT5 menolak blok <expert>.
	normalized := strings.ReplaceAll(strings.ReplaceAll(chartContent, "\r\n", "\n"), "\r", "")
	cleanExpert := strings.ReplaceAll(strings.ReplaceAll(expertBlock, "\r\n", "\n"), "\r", "")

	lower := strings.ToLower(normalized)
	startIdx := strings.Index(lower, "<expert>")
	endIdx := strings.Index(lower, "</expert>")
	if startIdx >= 0 && endIdx > startIdx && endIdx+len("</expert>") <= len(normalized) {
		replaced := normalized[:startIdx] + cleanExpert + normalized[endIdx+len("</expert>"):]
		return strings.ReplaceAll(replaced, "\n", "\r\n")
	}
	closeChart := strings.LastIndex(lower, "</chart>")
	if closeChart >= 0 && closeChart <= len(normalized) {
		inserted := normalized[:closeChart] + cleanExpert + "\n" + normalized[closeChart:]
		return strings.ReplaceAll(inserted, "\n", "\r\n")
	}
	return strings.ReplaceAll(normalized, "\n", "\r\n")
}

// upsertPermanentMT5Chart memasang atau memperbarui chart khusus RekaviaConnector
// di MQL5\Profiles\Charts\<profileName>\ serta order.wnd sehingga EA tetap aktif
// permanen walaupun MT5 ditutup lalu dibuka kembali dari shortcut Windows.
func upsertPermanentMT5Chart(dataDir, profileName, symbol, token, serverURL string, magicNumber int64) error {
	return upsertPermanentMT5ChartForServer(dataDir, profileName, "", symbol, token, serverURL, magicNumber)
}

func upsertPermanentMT5ChartForServer(dataDir, profileName, activeServer, symbol, token, serverURL string, magicNumber int64) error {
	if strings.TrimSpace(profileName) == "" {
		profileName = "Default"
	}
	profileDir := filepath.Join(dataDir, "MQL5", "Profiles", "Charts", profileName)
	if err := os.MkdirAll(profileDir, 0o755); err != nil {
		return err
	}

	serverSyms := collectMT5ServerSymbols(dataDir, activeServer)
	expertBlock := buildMT5ExpertBlock(token, serverURL, magicNumber)

	entries, err := os.ReadDir(profileDir)
	if err != nil {
		return err
	}

	existingNames := make(map[string]bool)
	existingRekaviaFile := ""
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		lower := strings.ToLower(name)
		if !strings.HasSuffix(lower, ".chr") {
			continue
		}
		existingNames[lower] = true
		raw, err := os.ReadFile(filepath.Join(profileDir, name))
		if err != nil {
			continue
		}
		txt := decodeTextAuto(raw)
		lowerTxt := strings.ToLower(txt)
		if strings.Contains(lowerTxt, "name=ilaconnector") || strings.Contains(lowerTxt, "name=rekaviaconnector") {
			existingRekaviaFile = name
			updated := replaceOrAppendExpertBlock(txt, expertBlock)
			currentSym := strings.TrimSpace(extractSymbolFromChart(updated))
			needReplaceSym := false
			if strings.TrimSpace(symbol) != "" {
				if len(serverSyms) > 0 {
					if _, valid := serverSyms[strings.ToUpper(currentSym)]; !valid {
						needReplaceSym = true
					}
				} else if !strings.EqualFold(symbol, "EURUSD") && strings.EqualFold(currentSym, "EURUSD") {
					needReplaceSym = true
				}
			}
			if needReplaceSym {
				updated = replaceChartSymbolLine(updated, symbol)
			}
			if err := os.WriteFile(filepath.Join(profileDir, name), encodeUTF16LEBOM(updated), 0o600); err != nil {
				return err
			}
			break
		}
	}

	targetFile := existingRekaviaFile
	if targetFile == "" {
		for idx := 1; idx <= 99; idx++ {
			candidate := fmt.Sprintf("chart%02d.chr", idx)
			if !existingNames[strings.ToLower(candidate)] {
				targetFile = candidate
				break
			}
		}
		if targetFile == "" {
			targetFile = "chart99.chr"
		}
		content := buildPermanentMT5ChartContent(symbol, token, serverURL, magicNumber)
		if err := os.WriteFile(filepath.Join(profileDir, targetFile), encodeUTF16LEBOM(content), 0o600); err != nil {
			return err
		}
	}

	// Pastikan targetFile terdaftar di order.wnd agar MT5 pasti membukanya.
	orderPath := filepath.Join(profileDir, "order.wnd")
	var orderLines []string
	foundInOrder := false
	if rawOrder, err := os.ReadFile(orderPath); err == nil {
		for _, line := range strings.Split(strings.ReplaceAll(decodeTextAuto(rawOrder), "\r\n", "\n"), "\n") {
			t := strings.TrimSpace(line)
			if t == "" {
				continue
			}
			if strings.EqualFold(t, targetFile) {
				foundInOrder = true
			}
			orderLines = append(orderLines, t)
		}
	}
	if !foundInOrder {
		orderLines = append(orderLines, targetFile)
		orderText := strings.Join(orderLines, "\r\n") + "\r\n"
		if err := os.WriteFile(orderPath, encodeUTF16LEBOM(orderText), 0o644); err != nil {
			return err
		}
	}
	return nil
}

func buildMT4ExpertBlock(token, serverURL string, magicNumber int64) string {
	// flags=337: Allow live trading + Long & Short aktif, Allow DLL imports nonaktif.
	return fmt.Sprintf(
		"<expert>\r\n"+
			"name=ILAConnector\r\n"+
			"flags=337\r\n"+
			"window_num=0\r\n"+
			"<inputs>\r\n"+
			"InpConnectorToken=%s\r\n"+
			"InpServerURL=%s\r\n"+
			"InpMagicNumber=%d\r\n"+
			"InpMaxJitterMs=1500\r\n"+
			"InpAllowCustomPrefixSuffix=true\r\n"+
			"InpAutoLocalBridge=true\r\n"+
			"</inputs>\r\n"+
			"</expert>",
		strings.TrimSpace(token),
		strings.TrimRight(strings.TrimSpace(serverURL), "/"),
		magicNumber,
	)
}

func buildPermanentMT4ChartContent(symbol, token, serverURL string, magicNumber int64) string {
	chartID := time.Now().UTC().UnixNano() / 100
	expertBlock := buildMT4ExpertBlock(token, serverURL, magicNumber)
	return fmt.Sprintf(
		"<chart>\r\n"+
			"id=%d\r\n"+
			"symbol=%s\r\n"+
			"period=15\r\n"+
			"leftpos=0\r\n"+
			"digits=5\r\n"+
			"scale=8\r\n"+
			"graph=1\r\n"+
			"fore=0\r\n"+
			"grid=1\r\n"+
			"volume=0\r\n"+
			"scroll=1\r\n"+
			"shift=1\r\n"+
			"ohlc=1\r\n"+
			"askline=1\r\n"+
			"days=0\r\n"+
			"descriptions=0\r\n"+
			"shift_size=20\r\n"+
			"fixed_pos=0\r\n"+
			"window_left=0\r\n"+
			"window_top=0\r\n"+
			"window_right=960\r\n"+
			"window_bottom=540\r\n"+
			"window_type=3\r\n"+
			"background_color=0\r\n"+
			"foreground_color=16777215\r\n"+
			"barup_color=65280\r\n"+
			"bardown_color=65280\r\n"+
			"bullcandle_color=0\r\n"+
			"bearcandle_color=16777215\r\n"+
			"chartline_color=65280\r\n"+
			"volumes_color=3329330\r\n"+
			"grid_color=10061943\r\n"+
			"askline_color=255\r\n"+
			"stops_color=255\r\n"+
			"<window>\r\n"+
			"height=100\r\n"+
			"<indicator>\r\n"+
			"name=main\r\n"+
			"</indicator>\r\n"+
			"</window>\r\n"+
			"%s\r\n"+
			"</chart>\r\n",
		chartID,
		symbol,
		expertBlock,
	)
}

// upsertPermanentMT4Chart memasang atau memperbarui chart ILAConnector di profiles\<profileName>\
// beserta order.wnd menggunakan format teks 8-bit/ANSI standar MetaTrader 4.
func upsertPermanentMT4Chart(dataDir, profileName, symbol, token, serverURL string, magicNumber int64) error {
	return upsertPermanentMT4ChartForServer(dataDir, profileName, "", symbol, token, serverURL, magicNumber)
}

func upsertPermanentMT4ChartForServer(dataDir, profileName, activeServer, symbol, token, serverURL string, magicNumber int64) error {
	if strings.TrimSpace(profileName) == "" {
		profileName = "default"
	}
	profileDir := filepath.Join(dataDir, "profiles", profileName)
	if err := os.MkdirAll(profileDir, 0o755); err != nil {
		return err
	}

	serverSyms := collectMT4ServerSymbols(dataDir, activeServer)
	expertBlock := buildMT4ExpertBlock(token, serverURL, magicNumber)

	entries, err := os.ReadDir(profileDir)
	if err != nil {
		return err
	}

	existingNames := make(map[string]bool)
	existingILAFile := ""
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		lower := strings.ToLower(name)
		if !strings.HasSuffix(lower, ".chr") {
			continue
		}
		existingNames[lower] = true
		raw, readErr := os.ReadFile(filepath.Join(profileDir, name))
		if readErr != nil {
			continue
		}
		txt := decodeTextAuto(raw)
		lowerTxt := strings.ToLower(txt)
		if strings.Contains(lowerTxt, "name=ilaconnector") {
			existingILAFile = name
			updated := replaceOrAppendExpertBlock(txt, expertBlock)
			currentSym := strings.TrimSpace(extractSymbolFromChart(updated))
			needReplaceSym := false
			if strings.TrimSpace(symbol) != "" {
				if len(serverSyms) > 0 {
					if _, valid := serverSyms[strings.ToUpper(currentSym)]; !valid {
						needReplaceSym = true
					}
				} else if !strings.EqualFold(symbol, "EURUSD") && strings.EqualFold(currentSym, "EURUSD") {
					needReplaceSym = true
				}
			}
			if needReplaceSym {
				updated = replaceChartSymbolLine(updated, symbol)
			}
			if err := os.WriteFile(filepath.Join(profileDir, name), []byte(updated), 0o600); err != nil {
				return err
			}
			break
		}
	}

	targetFile := existingILAFile
	if targetFile == "" {
		for idx := 1; idx <= 99; idx++ {
			candidate := fmt.Sprintf("chart%02d.chr", idx)
			if !existingNames[strings.ToLower(candidate)] {
				targetFile = candidate
				break
			}
		}
		if targetFile == "" {
			targetFile = "chart99.chr"
		}
		content := buildPermanentMT4ChartContent(symbol, token, serverURL, magicNumber)
		if err := os.WriteFile(filepath.Join(profileDir, targetFile), []byte(content), 0o600); err != nil {
			return err
		}
	}

	orderPath := filepath.Join(profileDir, "order.wnd")
	var orderLines []string
	foundInOrder := false
	if rawOrder, err := os.ReadFile(orderPath); err == nil {
		for _, line := range strings.Split(strings.ReplaceAll(decodeTextAuto(rawOrder), "\r\n", "\n"), "\n") {
			t := strings.TrimSpace(line)
			if t == "" {
				continue
			}
			if strings.EqualFold(t, targetFile) {
				foundInOrder = true
			}
			orderLines = append(orderLines, t)
		}
	}
	if !foundInOrder {
		orderLines = append(orderLines, targetFile)
		orderText := strings.Join(orderLines, "\r\n") + "\r\n"
		if err := os.WriteFile(orderPath, []byte(orderText), 0o644); err != nil {
			return err
		}
	}
	return nil
}

func replaceChartSymbolLine(content, newSymbol string) string {
	normalized := strings.ReplaceAll(content, "\r\n", "\n")
	lines := strings.Split(normalized, "\n")
	for i, line := range lines {
		if strings.HasPrefix(strings.ToLower(strings.TrimSpace(line)), "symbol=") {
			lines[i] = "symbol=" + strings.TrimSpace(newSymbol)
			break
		}
	}
	return strings.Join(lines, "\r\n")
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

// ensureCommonIniExpertsEnabled menyalakan Enabled=1 serta menonaktifkan auto-disable
// saat pindah akun/profil (Account=0, Profile=0) pada section [Experts] sambil
// mempertahankan seluruh baris lain (termasuk WebRequestUrl terenkripsi) utuh.
func ensureCommonIniExpertsEnabled(content string) string {
	return ensureCommonIniExpertsEnabledForPlatform(content, false)
}

func ensureCommonIniExpertsEnabledForPlatform(content string, includeMT4LiveTrading bool) string {
	normalized := strings.ReplaceAll(content, "\r\n", "\n")
	lines := strings.Split(normalized, "\n")
	out := make([]string, 0, len(lines)+8)

	inExperts := false
	foundExperts := false
	wroteEnabled := false
	wroteAccount := false
	wroteProfile := false
	wroteAllowLive := false

	flushMissing := func() {
		if !wroteEnabled {
			out = append(out, "Enabled=1")
			wroteEnabled = true
		}
		if includeMT4LiveTrading && !wroteAllowLive {
			out = append(out, "AllowLiveTrading=1")
			wroteAllowLive = true
		}
		if !wroteAccount {
			out = append(out, "Account=0")
			wroteAccount = true
		}
		if !wroteProfile {
			out = append(out, "Profile=0")
			wroteProfile = true
		}
	}

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]") {
			if inExperts {
				flushMissing()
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
			if eq > 0 {
				key := strings.ToLower(strings.TrimSpace(trimmed[:eq]))
				switch key {
				case "enabled":
					out = append(out, "Enabled=1")
					wroteEnabled = true
					continue
				case "allowlivetrading":
					if includeMT4LiveTrading {
						out = append(out, "AllowLiveTrading=1")
						wroteAllowLive = true
						continue
					}
				case "account":
					out = append(out, "Account=0")
					wroteAccount = true
					continue
				case "profile":
					out = append(out, "Profile=0")
					wroteProfile = true
					continue
				}
			}
		}
		out = append(out, line)
	}

	if inExperts {
		flushMissing()
	} else if !foundExperts {
		if len(out) > 0 && strings.TrimSpace(out[len(out)-1]) != "" {
			out = append(out, "")
		}
		if includeMT4LiveTrading {
			out = append(out, "[Experts]", "Enabled=1", "AllowLiveTrading=1", "Account=0", "Profile=0")
		} else {
			out = append(out, "[Experts]", "Enabled=1", "Account=0", "Profile=0")
		}
	}

	return strings.Join(out, "\r\n")
}

func isUTF16LEBytes(raw []byte) bool {
	if len(raw) >= 2 && raw[0] == 0xFF && raw[1] == 0xFE {
		return true
	}
	if len(raw) >= 4 && len(raw)%2 == 0 {
		nullOdd := 0
		sample := minInt(len(raw), 64)
		for i := 1; i < sample; i += 2 {
			if raw[i] == 0 {
				nullOdd++
			}
		}
		return nullOdd >= sample/4
	}
	return false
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
func findRunningMT5Processes() (map[string][]uint32, int) {
	return findRunningMetaTraderProcesses("terminal64.exe")
}

// findRunningMetaTraderProcesses memetakan path lengkap executable MetaTrader (terminal64.exe atau terminal.exe) -> daftar PID,
// serta menghitung proses yang gagal dibaca path-nya (mis. berjalan sebagai Admin).
func findRunningMetaTraderProcesses(targetExe string) (map[string][]uint32, int) {
	want := strings.ToLower(strings.TrimSpace(targetExe))
	out := make(map[string][]uint32)
	unreadable := 0
	snap, _, _ := procCreateToolhelp32Snap.Call(th32csSnapProcess, 0)
	if snap == 0 || snap == invalidHandleValueMT5 {
		return out, 0
	}
	defer procCloseHandleMT5.Call(snap)

	var pe processEntry32W
	pe.dwSize = uint32(unsafe.Sizeof(pe))
	r, _, _ := procProcess32FirstW.Call(snap, uintptr(unsafe.Pointer(&pe)))
	for r != 0 {
		exeName := strings.ToLower(syscall.UTF16ToString(pe.szExeFile[:]))
		if exeName == want {
			if fullPath := queryProcessImagePath(pe.th32ProcessID); fullPath != "" {
				norm := strings.ToLower(filepath.Clean(fullPath))
				out[norm] = append(out[norm], pe.th32ProcessID)
			} else {
				unreadable++
			}
		}
		r, _, _ = procProcess32NextW.Call(snap, uintptr(unsafe.Pointer(&pe)))
	}
	return out, unreadable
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
			// Kirim WM_CLOSE ke semua top-level window milik MT5 termasuk saat minimize/tray.
			procPostMessageWMT5.Call(hwnd, wmCloseMT5, 0, 0)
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

// launchMT5Minimized membuka terminal64.exe secara minimized (SW_SHOWMINNOACTIVE)
// agar langsung turun ke taskbar tanpa mengganggu jendela aktif pengguna.
func launchMT5Minimized(exePath, installDir string, portable bool) error {
	cmdLine := `"` + exePath + `"`
	if portable {
		cmdLine += " /portable"
	}
	appPtr, err := syscall.UTF16PtrFromString(exePath)
	if err != nil {
		return err
	}
	cmdPtr, err := syscall.UTF16PtrFromString(cmdLine)
	if err != nil {
		return err
	}
	dirPtr, err := syscall.UTF16PtrFromString(installDir)
	if err != nil {
		return err
	}
	var si syscall.StartupInfo
	si.Cb = uint32(unsafe.Sizeof(si))
	si.Flags = syscall.STARTF_USESHOWWINDOW
	si.ShowWindow = swShowMinNoActive
	var pi syscall.ProcessInformation
	if err := syscall.CreateProcess(appPtr, cmdPtr, nil, nil, false, 0, nil, dirPtr, &si, &pi); err != nil {
		return err
	}
	_ = syscall.CloseHandle(pi.Thread)
	_ = syscall.CloseHandle(pi.Process)
	return nil
}

// autoLaunchConfiguredMT5 menjalankan semua terminal MetaTrader (MT5/MT4) yang toggle auto-launch-nya aktif
// apabila proses terminal64.exe / terminal.exe pada path tersebut belum berjalan.
func autoLaunchConfiguredMT5(
	entries []store.MT5AutoLaunchEntry,
	runningByExe map[string][]uint32,
	launcher func(exePath, installDir string, portable bool) error,
) int {
	if len(entries) == 0 {
		return 0
	}
	if runningByExe == nil {
		runningByExe, _ = findRunningMetaTraderProcesses("terminal64.exe")
		runningMT4, _ := findRunningMetaTraderProcesses("terminal.exe")
		for k, v := range runningMT4 {
			runningByExe[k] = append(runningByExe[k], v...)
		}
	}
	if launcher == nil {
		launcher = launchMT5Minimized
	}
	launched := make(map[string]struct{})
	count := 0
	for _, entry := range entries {
		if !entry.Enabled {
			continue
		}
		installDir := strings.TrimSpace(entry.InstallDir)
		if installDir == "" {
			continue
		}
		exePath := filepath.Join(installDir, metaTraderExeName(entry.Platform))
		info, err := os.Stat(exePath)
		if err != nil || info.IsDir() {
			continue
		}
		exeNorm := strings.ToLower(filepath.Clean(exePath))
		if _, done := launched[exeNorm]; done {
			continue
		}
		if len(runningByExe[exeNorm]) > 0 {
			launched[exeNorm] = struct{}{}
			continue
		}
		if err := launcher(exePath, installDir, entry.Portable); err == nil {
			launched[exeNorm] = struct{}{}
			count++
		}
	}
	return count
}

// findMT5TerminalByAccountPreset mencari terminal MT5 atau MT4 lokal yang memiliki preset
// ILA_<shortID>.set agar akun tetap dapat menyalakan auto-launch tanpa pasang ulang.
func findMT5TerminalByAccountPreset(accountID string) *MT5TerminalInfo {
	shortID := sanitizeMT5ShortID(accountID)
	presetCandidates := []string{"ILA_" + shortID + ".set", "Rekavia_" + shortID + ".set"}
	for _, check := range []struct {
		platform string
		mqlRoot  string
	}{
		{platform: "mt5", mqlRoot: "MQL5"},
		{platform: "mt4", mqlRoot: "MQL4"},
	} {
		res := DiscoverMetaTraderTerminals(check.platform)
		for i := range res.Terminals {
			term := res.Terminals[i]
			if strings.TrimSpace(term.DataDir) == "" {
				continue
			}
			for _, presetFile := range presetCandidates {
				p := filepath.Join(term.DataDir, check.mqlRoot, "Presets", presetFile)
				if info, err := os.Stat(p); err == nil && !info.IsDir() {
					return &term
				}
			}
		}
	}
	return nil
}
