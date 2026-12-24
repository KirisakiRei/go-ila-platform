//go:build windows

package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"ila/backend/internal/desktopconnector/engine"
)

type desktopUpdater struct {
	dataDir        string
	serverURL      string
	logs           *engine.RingLog
	tokensProvider func() []string
	onReady        func(version string)
	discoverMT5    func() MT5DiscoverResult
	client         *http.Client

	mu           sync.Mutex
	state        desktopUpdateState
	readyPath    string
	readySHA256  string
	checkingBusy bool
}

func newDesktopUpdater(dataDir, serverURL string, logs *engine.RingLog, tokensProvider func() []string, onReady func(version string)) *desktopUpdater {
	return &desktopUpdater{
		dataDir:        dataDir,
		serverURL:      strings.TrimRight(strings.TrimSpace(serverURL), "/"),
		logs:           logs,
		tokensProvider: tokensProvider,
		onReady:        onReady,
		client:         &http.Client{Timeout: 5 * time.Minute},
		state: desktopUpdateState{
			CurrentVersion: desktopAppVersion,
			Status:         "idle",
		},
	}
}

func (u *desktopUpdater) Start(ctx context.Context) {
	go func() {
		u.cleanupOldUpdates("")
		select {
		case <-ctx.Done():
			return
		case <-time.After(8 * time.Second):
		}
		u.CheckAndDownload(ctx)

		ticker := time.NewTicker(2 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				u.CheckAndDownload(ctx)
			}
		}
	}()
}

func (u *desktopUpdater) State() desktopUpdateState {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.state
}

func (u *desktopUpdater) CheckAndDownload(ctx context.Context) desktopUpdateState {
	u.mu.Lock()
	if u.checkingBusy {
		st := u.state
		u.mu.Unlock()
		return st
	}
	u.checkingBusy = true
	if u.state.Status != "ready" {
		u.state.Status = "checking"
		u.state.Error = ""
		u.state.Progress = 0
	}
	u.mu.Unlock()

	defer func() {
		u.mu.Lock()
		u.checkingBusy = false
		u.mu.Unlock()
	}()

	manifestURL := u.serverURL + "/api/v1/connectors/latest"
	reqCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, manifestURL, nil)
	if err != nil {
		return u.setError("URL manifest tidak valid")
	}
	resp, err := u.client.Do(req)
	if err != nil {
		return u.setError("Gagal mengecek pembaruan")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return u.setError(fmt.Sprintf("Server manifest HTTP %d", resp.StatusCode))
	}

	var parsed connectorManifestResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64*1024)).Decode(&parsed); err != nil {
		return u.setError("Format manifest tidak sah")
	}

	// Sinkronkan MT5 EA di latar belakang setiap kali manifest dicek,
	// independen dari status pembaruan aplikasi Desktop sendiri.
	u.syncMT5EA(ctx, parsed.Data.MT5EA)

	entry := parsed.Data.DesktopWin
	if entry == nil || strings.TrimSpace(entry.Version) == "" {
		return u.setUpToDate()
	}
	if compareSemver(entry.Version, desktopAppVersion) <= 0 {
		return u.setUpToDate()
	}

	expectedHash := strings.ToLower(strings.TrimSpace(entry.SHA256))
	if len(expectedHash) != 64 {
		return u.setError("Checksum pembaruan tidak valid")
	}

	downloadURL, err := u.resolveDownloadURL(entry.DownloadURL)
	if err != nil {
		return u.setError(err.Error())
	}

	updatesDir := filepath.Join(u.dataDir, "updates")
	if err := os.MkdirAll(updatesDir, 0o700); err != nil {
		return u.setError("Gagal menyiapkan folder pembaruan")
	}
	safeVer := strings.Map(func(r rune) rune {
		if (r >= '0' && r <= '9') || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || r == '.' || r == '-' {
			return r
		}
		return '_'
	}, entry.Version)
	targetPath := filepath.Join(updatesDir, "ILAConnector-"+safeVer+".exe")

	// Jika sudah terunduh sebelumnya dan SHA-256 cocok, langsung siap restart.
	if fileMatchesSHA256(targetPath, expectedHash) {
		return u.markReady(entry.Version, entry.Notes, targetPath, expectedHash)
	}

	u.mu.Lock()
	u.state.LatestVersion = entry.Version
	u.state.Notes = entry.Notes
	u.state.Status = "downloading"
	u.state.Progress = 0
	u.state.Error = ""
	u.mu.Unlock()

	if u.logs != nil {
		u.logs.Add("INFO", "Updater", "Mengunduh pembaruan v"+entry.Version+" di latar belakang...")
	}

	partPath := targetPath + ".part"
	_ = os.Remove(partPath)

	tokens := u.collectAuthTokens(nil)
	if len(tokens) == 0 {
		tokens = []string{""}
	}

	var dlResp *http.Response
	for i, tok := range tokens {
		dlReq, err := http.NewRequestWithContext(ctx, http.MethodGet, downloadURL, nil)
		if err != nil {
			return u.setError("URL unduhan tidak valid")
		}
		if tok != "" {
			dlReq.Header.Set("Authorization", "Bearer "+tok)
		}
		resp, err := u.client.Do(dlReq)
		if err != nil {
			return u.setError("Gagal mengunduh pembaruan")
		}
		if resp.StatusCode == http.StatusUnauthorized && i+1 < len(tokens) {
			_ = resp.Body.Close()
			continue
		}
		dlResp = resp
		break
	}
	defer dlResp.Body.Close()
	if dlResp.StatusCode == http.StatusUnauthorized {
		return u.setError("Unduhan gagal (HTTP 401): tautkan akun konektor atau unduh manual dari halaman Akun")
	}
	if dlResp.StatusCode != http.StatusOK {
		return u.setError(fmt.Sprintf("Unduhan gagal (HTTP %d)", dlResp.StatusCode))
	}

	f, err := os.OpenFile(partPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o700)
	if err != nil {
		return u.setError("Gagal membuat berkas pembaruan")
	}

	hasher := sha256.New()
	total := dlResp.ContentLength
	if total <= 0 {
		total = entry.SizeBytes
	}
	buf := make([]byte, 64*1024)
	var written int64
	for {
		n, readErr := dlResp.Body.Read(buf)
		if n > 0 {
			if _, wErr := f.Write(buf[:n]); wErr != nil {
				_ = f.Close()
				_ = os.Remove(partPath)
				return u.setError("Gagal menulis berkas pembaruan")
			}
			_, _ = hasher.Write(buf[:n])
			written += int64(n)
			if total > 0 {
				pct := int((written * 100) / total)
				if pct > 99 {
					pct = 99
				}
				u.mu.Lock()
				u.state.Progress = pct
				u.mu.Unlock()
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			_ = f.Close()
			_ = os.Remove(partPath)
			return u.setError("Koneksi terputus saat mengunduh pembaruan")
		}
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(partPath)
		return u.setError("Gagal menutup berkas pembaruan")
	}

	actualHash := hex.EncodeToString(hasher.Sum(nil))
	if !strings.EqualFold(actualHash, expectedHash) {
		_ = os.Remove(partPath)
		return u.setError("Verifikasi SHA-256 pembaruan tidak cocok")
	}
	if err := os.Rename(partPath, targetPath); err != nil {
		_ = os.Remove(partPath)
		return u.setError("Gagal menyiapkan berkas pembaruan")
	}
	u.cleanupOldUpdates(targetPath)
	return u.markReady(entry.Version, entry.Notes, targetPath, expectedHash)
}

// cleanupOldUpdates menghapus sisa berkas unduhan versi lama atau .part di folder updates
// agar penyimpanan lokal tidak menumpuk dari pembaruan sebelumnya.
func (u *desktopUpdater) cleanupOldUpdates(keepPath string) {
	updatesDir := filepath.Join(u.dataDir, "updates")
	entries, err := os.ReadDir(updatesDir)
	if err != nil {
		return
	}
	keepNorm := strings.ToLower(filepath.Clean(keepPath))
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		full := filepath.Join(updatesDir, entry.Name())
		if keepPath != "" && strings.EqualFold(filepath.Clean(full), keepNorm) {
			continue
		}
		_ = os.Remove(full)
	}
}

// ApplyAndRestart menukar binary yang sedang berjalan setelah proses ini keluar
// lalu meluncurkan ulang ILA Platform versi baru tanpa jendela CMD.
func (u *desktopUpdater) ApplyAndRestart(onQuit func()) error {
	u.mu.Lock()
	readyPath := u.readyPath
	expectedHash := u.readySHA256
	ver := u.state.LatestVersion
	u.mu.Unlock()

	if readyPath == "" || expectedHash == "" {
		return errors.New("belum ada pembaruan yang siap dipasang")
	}
	if !fileMatchesSHA256(readyPath, expectedHash) {
		return errors.New("berkas pembaruan tidak valid atau berubah")
	}
	curExe, err := currentExePath()
	if err != nil {
		return fmt.Errorf("gagal membaca lokasi aplikasi: %w", err)
	}

	pid := os.Getpid()
	psEsc := func(s string) string { return strings.ReplaceAll(s, "'", "''") }
	script := fmt.Sprintf(
		"$p=%d; for($i=0;$i -lt 60;$i++){ if(-not (Get-Process -Id $p -ErrorAction SilentlyContinue)){ break }; Start-Sleep -Milliseconds 250 }; "+
			"Move-Item -Force -LiteralPath '%s' -Destination '%s'; "+
			"Start-Process -FilePath '%s'",
		pid, psEsc(readyPath), psEsc(curExe), psEsc(curExe),
	)

	cmd := exec.Command("powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", script)
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: 0x08000000, // CREATE_NO_WINDOW
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("gagal menjalankan pemasang pembaruan: %w", err)
	}
	if u.logs != nil {
		u.logs.Add("INFO", "Updater", "Memasang pembaruan v"+ver+" dan memulai ulang...")
	}
	if onQuit != nil {
		onQuit()
	}
	return nil
}

func (u *desktopUpdater) resolveDownloadURL(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		raw = "/api/v1/connectors/downloads/desktop-win"
	}
	if strings.HasPrefix(raw, "/") {
		return u.serverURL + raw, nil
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return "", errors.New("URL unduhan pembaruan tidak sah")
	}
	if parsed.Scheme != "https" && parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1" {
		return "", errors.New("unduhan pembaruan wajib memakai HTTPS")
	}
	return parsed.String(), nil
}

func (u *desktopUpdater) markReady(version, notes, path, hash string) desktopUpdateState {
	u.mu.Lock()
	u.readyPath = path
	u.readySHA256 = hash
	u.state.LatestVersion = version
	u.state.Notes = notes
	u.state.Status = "ready"
	u.state.Progress = 100
	u.state.Error = ""
	st := u.state
	u.mu.Unlock()

	if u.logs != nil {
		u.logs.Add("INFO", "Updater", "Pembaruan v"+version+" siap dipasang — klik Restart untuk Update")
	}
	if u.onReady != nil {
		u.onReady(version)
	}
	return st
}

func (u *desktopUpdater) setUpToDate() desktopUpdateState {
	u.mu.Lock()
	if u.state.Status != "ready" {
		u.state.Status = "up_to_date"
		u.state.Progress = 0
		u.state.Error = ""
	}
	st := u.state
	u.mu.Unlock()
	return st
}

func (u *desktopUpdater) setError(msg string) desktopUpdateState {
	u.mu.Lock()
	if u.state.Status != "ready" {
		u.state.Status = "error"
		u.state.Error = msg
	}
	st := u.state
	u.mu.Unlock()
	return st
}

func fileMatchesSHA256(path, expectedHex string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return false
	}
	return strings.EqualFold(hex.EncodeToString(h.Sum(nil)), expectedHex)
}

// syncMT5EA memeriksa semua terminal MT5 yang sudah terpasang RekaviaConnector.ex5
// dan memperbarui binary .ex5 secara otomatis bila SHA-256 berbeda dari manifest server.
// MT5 akan melakukan hot-reload pada .ex5 secara otomatis tanpa user perlu menautkan ulang.
func (u *desktopUpdater) syncMT5EA(ctx context.Context, entry *desktopManifestEntry) {
	if entry == nil {
		return
	}
	expectedHash := strings.ToLower(strings.TrimSpace(entry.SHA256))
	if len(expectedHash) != 64 {
		return
	}
	rawURL := strings.TrimSpace(entry.DownloadURL)
	if rawURL == "" {
		rawURL = "/api/v1/connectors/downloads/mt5-ea"
	}
	downloadURL, err := u.resolveDownloadURL(rawURL)
	if err != nil {
		if u.logs != nil {
			u.logs.Add("WARN", "Updater", "URL unduhan MT5 EA tidak valid: "+err.Error())
		}
		return
	}

	discover := u.discoverMT5
	if discover == nil {
		discover = DiscoverMT5Terminals
	}
	res := discover()
	if !res.OK || len(res.Terminals) == 0 {
		return
	}

	type outdatedTarget struct {
		term  MT5TerminalInfo
		paths []string
	}
	var outdated []outdatedTarget
	for _, term := range res.Terminals {
		if !term.EAInstalled || strings.TrimSpace(term.DataDir) == "" {
			continue
		}
		var paths []string
		for _, eaName := range []string{"ILAConnector.ex5", "RekaviaConnector.ex5"} {
			eaPath := filepath.Join(term.DataDir, "MQL5", "Experts", eaName)
			if _, statErr := os.Stat(eaPath); statErr != nil {
				continue
			}
			if !fileMatchesSHA256(eaPath, expectedHash) {
				paths = append(paths, eaPath)
			}
		}
		if len(paths) > 0 {
			outdated = append(outdated, outdatedTarget{term: term, paths: paths})
		}
	}
	if len(outdated) == 0 {
		return
	}

	tokens := u.collectAuthTokens(res.Terminals)
	if len(tokens) == 0 {
		tokens = []string{""}
	}

	reqCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()

	var dlResp *http.Response
	for i, tok := range tokens {
		dlReq, reqErr := http.NewRequestWithContext(reqCtx, http.MethodGet, downloadURL, nil)
		if reqErr != nil {
			return
		}
		if tok != "" {
			dlReq.Header.Set("Authorization", "Bearer "+tok)
		}
		resp, doErr := u.client.Do(dlReq)
		if doErr != nil {
			if u.logs != nil {
				u.logs.Add("WARN", "Updater", "Gagal mengunduh pembaruan MT5 EA: "+doErr.Error())
			}
			return
		}
		if (resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden) && i+1 < len(tokens) {
			_ = resp.Body.Close()
			continue
		}
		dlResp = resp
		break
	}
	if dlResp == nil {
		return
	}
	defer dlResp.Body.Close()
	if dlResp.StatusCode != http.StatusOK {
		if u.logs != nil {
			u.logs.Add("WARN", "Updater", fmt.Sprintf("Unduhan pembaruan MT5 EA HTTP %d", dlResp.StatusCode))
		}
		return
	}

	data, err := io.ReadAll(io.LimitReader(dlResp.Body, 4*1024*1024))
	if err != nil || len(data) < 4096 {
		return
	}
	head := strings.TrimSpace(string(data[:minInt(len(data), 128)]))
	if strings.HasPrefix(head, "//+") || strings.HasPrefix(strings.ToLower(head), "<!doctype") || strings.HasPrefix(strings.ToLower(head), "<html") {
		return
	}
	actualSum := sha256.Sum256(data)
	if !strings.EqualFold(hex.EncodeToString(actualSum[:]), expectedHash) {
		if u.logs != nil {
			u.logs.Add("WARN", "Updater", "Verifikasi SHA-256 MT5 EA tidak cocok; pembaruan dibatalkan")
		}
		return
	}

	updated := 0
	for _, target := range outdated {
		termUpdated := false
		for _, eaPath := range target.paths {
			if err := replaceFileAtomicallyOrOverwrite(eaPath, data); err != nil {
				if u.logs != nil {
					u.logs.Add("WARN", "Updater", fmt.Sprintf("Gagal memperbarui EA di %s: %v", target.term.Name, err))
				}
				continue
			}
			termUpdated = true
		}
		if termUpdated {
			updated++
		}
	}
	if updated > 0 && u.logs != nil {
		ver := strings.TrimSpace(entry.Version)
		if ver == "" {
			ver = expectedHash[:8]
		}
		u.logs.Add("INFO", "Updater", fmt.Sprintf("EA MT5 otomatis diperbarui ke v%s pada %d terminal", ver, updated))
	}
}

func replaceFileAtomicallyOrOverwrite(dstPath string, data []byte) error {
	tmp := dstPath + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err == nil {
		if err := os.Rename(tmp, dstPath); err == nil {
			return nil
		}
		_ = os.Remove(tmp)
	}
	return os.WriteFile(dstPath, data, 0o644)
}

func (u *desktopUpdater) collectAuthTokens(terminals []MT5TerminalInfo) []string {
	seen := make(map[string]struct{})
	out := make([]string, 0, 4)
	add := func(raw string) {
		tok := strings.TrimSpace(raw)
		if tok == "" {
			return
		}
		if _, dup := seen[tok]; dup {
			return
		}
		seen[tok] = struct{}{}
		out = append(out, tok)
	}

	if u.tokensProvider != nil {
		for _, tok := range u.tokensProvider() {
			add(tok)
		}
	}

	if len(terminals) == 0 {
		discover := u.discoverMT5
		if discover == nil {
			discover = DiscoverMT5Terminals
		}
		res := discover()
		if res.OK {
			terminals = res.Terminals
		}
	}
	for _, term := range terminals {
		if strings.TrimSpace(term.DataDir) == "" {
			continue
		}
		for _, tok := range extractMT5ConnectorTokens(term.DataDir) {
			add(tok)
		}
	}
	return out
}

// extractMT5ConnectorTokens membaca InpConnectorToken dari preset Rekavia_*.set
// atau berkas chart aktif agar user MT5-only tetap bisa mengunduh pembaruan resmi.
func extractMT5ConnectorTokens(dataDir string) []string {
	var tokens []string
	seen := make(map[string]struct{})
	addFromText := func(txt string) {
		for _, line := range strings.Split(strings.ReplaceAll(txt, "\r\n", "\n"), "\n") {
			trimmed := strings.TrimSpace(line)
			if len(trimmed) < len("InpConnectorToken=")+8 {
				continue
			}
			if !strings.HasPrefix(trimmed, "InpConnectorToken=") {
				continue
			}
			tok := strings.TrimSpace(strings.TrimPrefix(trimmed, "InpConnectorToken="))
			if idx := strings.IndexAny(tok, "|;"); idx >= 0 {
				tok = strings.TrimSpace(tok[:idx])
			}
			if len(tok) < 8 {
				continue
			}
			if _, dup := seen[tok]; !dup {
				seen[tok] = struct{}{}
				tokens = append(tokens, tok)
			}
		}
	}

	presetsDir := filepath.Join(dataDir, "MQL5", "Presets")
	if entries, err := os.ReadDir(presetsDir); err == nil {
		for _, e := range entries {
			if e.IsDir() {
				continue
			}
			lower := strings.ToLower(e.Name())
			if (!strings.HasPrefix(lower, "ila_") && !strings.HasPrefix(lower, "rekavia_")) || !strings.HasSuffix(lower, ".set") {
				continue
			}
			if raw, rErr := os.ReadFile(filepath.Join(presetsDir, e.Name())); rErr == nil {
				addFromText(decodeTextAuto(raw))
			}
		}
	}

	if len(tokens) > 0 {
		return tokens
	}

	chartsRoot := filepath.Join(dataDir, "MQL5", "Profiles", "Charts")
	if profiles, err := os.ReadDir(chartsRoot); err == nil {
		for _, prof := range profiles {
			if !prof.IsDir() {
				continue
			}
			profDir := filepath.Join(chartsRoot, prof.Name())
			files, fErr := os.ReadDir(profDir)
			if fErr != nil {
				continue
			}
			for _, f := range files {
				if f.IsDir() || !strings.HasSuffix(strings.ToLower(f.Name()), ".chr") {
					continue
				}
				raw, rErr := os.ReadFile(filepath.Join(profDir, f.Name()))
				if rErr != nil {
					continue
				}
				txt := decodeTextAuto(raw)
				lowerTxt := strings.ToLower(txt)
				if strings.Contains(lowerTxt, "name=ilaconnector") || strings.Contains(lowerTxt, "name=rekaviaconnector") {
					addFromText(txt)
				}
			}
		}
	}
	return tokens
}
