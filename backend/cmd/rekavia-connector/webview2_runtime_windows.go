//go:build windows

package main

import (
	"context"
	"debug/pe"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"golang.org/x/sys/windows/registry"

	"ila/backend/internal/desktopconnector/engine"
)

const (
	webview2ClientGUID        = `{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}`
	webview2BootstrapURL      = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
	webview2ManualDownloadURL = "https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download-section"
	webview2MinInstallerBytes = 100 * 1024
)

type webview2Status struct {
	Installed bool
	WrongArch bool
	Version   string
	ExePath   string
}

func isValidWebView2Version(v string) bool {
	s := strings.TrimSpace(v)
	return s != "" && s != "0.0.0.0"
}

// inspectPEArch membaca header PE executable Windows untuk membedakan biner
// 64-bit (amd64) dari 32-bit (x86) tanpa menjalankan file tersebut.
func inspectPEArch(path string) (is64Bit bool, isValidPE bool) {
	f, err := pe.Open(path)
	if err != nil {
		return false, false
	}
	defer f.Close()
	switch f.FileHeader.Machine {
	case pe.IMAGE_FILE_MACHINE_AMD64, pe.IMAGE_FILE_MACHINE_ARM64:
		return true, true
	case pe.IMAGE_FILE_MACHINE_I386:
		return false, true
	default:
		return false, true
	}
}

func findWebView2Exe(version, regLocation string) string {
	candidates := make([]string, 0, 5)
	if loc := strings.TrimSpace(regLocation); loc != "" {
		candidates = append(candidates,
			filepath.Join(loc, version, "msedgewebview2.exe"),
			filepath.Join(loc, "msedgewebview2.exe"),
		)
	}
	if pf86 := strings.TrimSpace(os.Getenv("ProgramFiles(x86)")); pf86 != "" {
		candidates = append(candidates, filepath.Join(pf86, "Microsoft", "EdgeWebView", "Application", version, "msedgewebview2.exe"))
	}
	if pf := strings.TrimSpace(os.Getenv("ProgramFiles")); pf != "" {
		candidates = append(candidates, filepath.Join(pf, "Microsoft", "EdgeWebView", "Application", version, "msedgewebview2.exe"))
	}
	if localAppData := strings.TrimSpace(os.Getenv("LOCALAPPDATA")); localAppData != "" {
		candidates = append(candidates, filepath.Join(localAppData, "Microsoft", "EdgeWebView", "Application", version, "msedgewebview2.exe"))
	}
	for _, p := range candidates {
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
	}
	return ""
}

// detectWebView2Runtime memeriksa Registry resmi Microsoft Edge WebView2
// (system-wide HKLM dan per-user HKCU) serta memastikan arsitektur biner cocok
// dengan biner 64-bit aplikasi ini agar instalasi x86 di Windows Server 64-bit
// langsung terdeteksi.
func detectWebView2Runtime() webview2Status {
	type regProbe struct {
		root registry.Key
		path string
	}
	probes := []regProbe{
		{registry.LOCAL_MACHINE, `SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\` + webview2ClientGUID},
		{registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\EdgeUpdate\Clients\` + webview2ClientGUID},
		{registry.CURRENT_USER, `Software\Microsoft\EdgeUpdate\Clients\` + webview2ClientGUID},
	}

	var fallbackWrongArch *webview2Status
	for _, probe := range probes {
		k, err := registry.OpenKey(probe.root, probe.path, registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		pv, _, pvErr := k.GetStringValue("pv")
		loc, _, _ := k.GetStringValue("location")
		_ = k.Close()
		if pvErr != nil || !isValidWebView2Version(pv) {
			continue
		}

		exePath := findWebView2Exe(pv, loc)
		if exePath == "" {
			// Registry valid tetapi lokasi non-standar: biarkan WebView2 loader
			// Windows memverifikasinya tanpa false-positive pada Windows 10/11 normal.
			return webview2Status{Installed: true, Version: pv}
		}

		is64, validPE := inspectPEArch(exePath)
		if runtime.GOARCH == "amd64" && validPE && !is64 {
			st := webview2Status{Installed: false, WrongArch: true, Version: pv, ExePath: exePath}
			fallbackWrongArch = &st
			continue
		}
		return webview2Status{Installed: true, Version: pv, ExePath: exePath}
	}

	if fallbackWrongArch != nil {
		return *fallbackWrongArch
	}
	return webview2Status{}
}

// downloadWebView2Bootstrapper mengunduh Microsoft Edge WebView2 Evergreen
// Bootstrapper resmi ke folder sementara dan memverifikasi bahwa file benar-benar
// executable PE (bukan halaman error HTML / captive portal).
func downloadWebView2Bootstrapper(ctx context.Context, destPath string) error {
	reqCtx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, webview2BootstrapURL, nil)
	if err != nil {
		return fmt.Errorf("menyiapkan permintaan unduhan: %w", err)
	}
	req.Header.Set("User-Agent", "ILAPlatformDesktop/"+desktopAppVersion)

	client := &http.Client{Timeout: 90 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("mengunduh installer WebView2: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("server Microsoft mengembalikan status %d", resp.StatusCode)
	}

	f, err := os.Create(destPath)
	if err != nil {
		return fmt.Errorf("membuat file sementara installer: %w", err)
	}
	n, copyErr := io.Copy(f, io.LimitReader(resp.Body, 25*1024*1024))
	closeErr := f.Close()
	if copyErr != nil {
		_ = os.Remove(destPath)
		return fmt.Errorf("menyimpan installer WebView2: %w", copyErr)
	}
	if closeErr != nil {
		_ = os.Remove(destPath)
		return fmt.Errorf("menutup file installer WebView2: %w", closeErr)
	}
	if n < webview2MinInstallerBytes {
		_ = os.Remove(destPath)
		return errors.New("ukuran file installer WebView2 terlalu kecil")
	}
	if _, validPE := inspectPEArch(destPath); !validPE {
		_ = os.Remove(destPath)
		return errors.New("file yang diunduh bukan installer Windows yang valid")
	}
	return nil
}

// ensureWebView2Runtime memastikan Microsoft Edge WebView2 Runtime 64-bit
// tersedia sebelum jendela utama dibuat, sehingga tidak pernah muncul jendela
// putih kosong atau error buntu pada Windows Server / RDP baru.
func ensureWebView2Runtime(ctx context.Context, logs *engine.RingLog) bool {
	status := detectWebView2Runtime()
	if status.Installed {
		return true
	}

	if logs != nil {
		if status.WrongArch {
			logs.Add("warn", "system", fmt.Sprintf("WebView2 terdeteksi 32-bit (v%s) di %s; membutuhkan versi 64-bit", status.Version, status.ExePath))
		} else {
			logs.Add("warn", "system", "Microsoft Edge WebView2 Runtime tidak ditemukan di sistem")
		}
	}

	prompt := "ILA Platform membutuhkan Microsoft Edge WebView2 Runtime agar tampilan aplikasi dapat dibuka (umumnya belum terpasang bawaan di Windows Server / RDP).\n\nPasang secara otomatis sekarang? (Membutuhkan koneksi internet, ±1–2 menit)"
	if status.WrongArch {
		prompt = "Komponen Microsoft Edge WebView2 di perangkat ini berarsitektur 32-bit, sedangkan ILA Platform membutuhkan versi 64-bit.\n\nPasang Microsoft Edge WebView2 Runtime 64-bit secara otomatis sekarang? (Membutuhkan koneksi internet, ±1–2 menit)"
	}

	if !showConfirmDialog("ILA Platform — Komponen Pendukung", prompt) {
		return false
	}

	setupPath := filepath.Join(os.TempDir(), fmt.Sprintf("RekaviaWebView2Setup-%d.exe", time.Now().Unix()))
	defer func() { _ = os.Remove(setupPath) }()

	if err := downloadWebView2Bootstrapper(ctx, setupPath); err != nil {
		if logs != nil {
			logs.Add("error", "system", "Gagal mengunduh WebView2 Bootstrapper: "+err.Error())
		}
		offerManualWebView2Download("Gagal mengunduh komponen WebView2 secara otomatis. Periksa koneksi internet atau kebijakan firewall perangkat ini.")
		return false
	}

	installCtx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	// Tanpa /silent agar jendela progres resmi Microsoft terlihat dan pengguna
	// tahu proses instalasi sedang berjalan.
	cmd := exec.CommandContext(installCtx, setupPath, "/install")
	if err := cmd.Run(); err != nil {
		if logs != nil {
			logs.Add("error", "system", "Installer WebView2 selesai dengan error: "+err.Error())
		}
	}

	after := detectWebView2Runtime()
	if after.Installed {
		if logs != nil {
			logs.Add("info", "system", "Microsoft Edge WebView2 Runtime berhasil dipasang (v"+after.Version+")")
		}
		return true
	}

	if logs != nil {
		logs.Add("error", "system", "WebView2 Runtime masih belum terdeteksi setelah instalasi otomatis")
	}
	offerManualWebView2Download("Pemasangan otomatis WebView2 belum berhasil diselesaikan (kemungkinan diblokir kebijakan server atau memerlukan hak Administrator).")
	return false
}

func offerManualWebView2Download(reason string) {
	openPage := showConfirmDialog(
		"ILA Platform — Pasang WebView2",
		reason+"\n\nIngin membuka halaman unduhan resmi Microsoft Edge WebView2 (pilih Evergreen Standalone x64) di browser sekarang?",
	)
	if openPage {
		openBrowser(webview2ManualDownloadURL)
	}
}
