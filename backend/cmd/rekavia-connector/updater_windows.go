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
	targetPath := filepath.Join(updatesDir, "RekaviaConnector-"+safeVer+".exe")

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

	var tokens []string
	if u.tokensProvider != nil {
		tokens = u.tokensProvider()
	}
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
