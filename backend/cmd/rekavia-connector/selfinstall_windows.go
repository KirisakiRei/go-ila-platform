//go:build windows

package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const (
	uninstallRegPath    = `Software\Microsoft\Windows\CurrentVersion\Uninstall\ILAPlatform`
	installFolderName   = "ILA Platform"
	installedBinaryName = "ILAConnector.exe"
)

// canonicalInstallDir mengembalikan folder instalasi tetap per-user (%LOCALAPPDATA%\Programs\ILA Platform)
// tanpa memerlukan hak Administrator/UAC.
func canonicalInstallDir() (string, error) {
	base := strings.TrimSpace(os.Getenv("LOCALAPPDATA"))
	if base == "" {
		cfgDir, err := os.UserConfigDir()
		if err != nil {
			return "", err
		}
		base = filepath.Join(filepath.Dir(cfgDir), "Local")
	}
	return filepath.Join(base, "Programs", installFolderName), nil
}

func canonicalExePath() (string, error) {
	dir, err := canonicalInstallDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, installedBinaryName), nil
}

func sameWindowsPath(a, b string) bool {
	ca, errA := filepath.Abs(a)
	if errA == nil {
		a = ca
	}
	cb, errB := filepath.Abs(b)
	if errB == nil {
		b = cb
	}
	return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
}

// isDevOrTempBinary mencegah `go run` atau eksekusi test sementara memindahkan binary dev ke Programs.
func isDevOrTempBinary(exePath string) bool {
	low := strings.ToLower(filepath.Clean(exePath))
	if strings.Contains(low, `\go-build`) || strings.HasSuffix(low, `.test.exe`) {
		return true
	}
	return false
}

// ensureInstalledAndRelaunch melakukan self-install atau menimpa versi lama saat binary dijalankan
// dari luar folder instalasi tetap (mis. RekaviaConnector (5).exe di Downloads).
// Mengembalikan true bila installer sudah menyalin & meluncurkan binary terpasang sehingga proses ini harus keluar.
func ensureInstalledAndRelaunch(args []string) bool {
	curExe, err := currentExePath()
	if err != nil || isDevOrTempBinary(curExe) {
		return false
	}
	targetExe, err := canonicalExePath()
	if err != nil {
		return false
	}

	if sameWindowsPath(curExe, targetExe) {
		// Sudah berjalan dari lokasi tetap: pastikan metadata Installed Apps & Auto-Startup selalu sinkron.
		go syncInstalledMetadata(targetExe)
		return false
	}

	// 1. Tutup instance lama yang masih berjalan (termasuk versi lama di Downloads).
	stopOtherConnectorInstances(4 * time.Second)

	// 2. Pastikan folder instalasi tersedia lalu salin & timpa secara atomik.
	if err := os.MkdirAll(filepath.Dir(targetExe), 0o755); err != nil {
		showErrorDialog(
			"ILA Platform",
			"Gagal menyiapkan folder instalasi aplikasi. Pastikan ruang penyimpanan cukup dan folder pengguna tidak dibatasi.",
		)
		return false
	}
	if err := copyAndReplaceExe(curExe, targetExe); err != nil {
		showErrorDialog(
			"ILA Platform",
			"Gagal memasang atau memperbarui ILA Platform. Tutup aplikasi ILA Platform yang masih berjalan atau periksa antivirus, lalu coba lagi.",
		)
		return false
	}

	// 3. Perbarui integrasi Windows (Installed Apps, Auto-Startup jika aktif, Shortcut Desktop & Start Menu).
	_ = registerUninstallEntry(targetExe)
	if isAutoStartupEnabled() {
		_ = setAutoStartupForExe(true, targetExe)
	}
	_ = createShortcutsForExe(targetExe)

	// 4. Jalankan versi terpasang dengan argumen yang sama, lalu tutup proses sementara ini.
	cmd := exec.Command(targetExe, filterInstallerArgs(args)...)
	cmd.Dir = filepath.Dir(targetExe)
	if err := cmd.Start(); err != nil {
		showErrorDialog(
			"ILA Platform",
			"Aplikasi berhasil dipasang, tetapi gagal dibuka otomatis. Silakan buka ILA Platform dari ikon Desktop atau Start Menu.",
		)
		return false
	}
	return true
}

func syncInstalledMetadata(targetExe string) {
	_ = registerUninstallEntry(targetExe)
	// Jika registry Auto-Startup masih menunjuk path lama (mis. folder Downloads), arahkan ke path tetap.
	if curVal := readAutoStartupCommand(); curVal != "" && !strings.Contains(strings.ToLower(curVal), strings.ToLower(targetExe)) {
		_ = setAutoStartupForExe(true, targetExe)
	}
}

func filterInstallerArgs(args []string) []string {
	out := make([]string, 0, len(args))
	for _, a := range args {
		low := strings.ToLower(strings.TrimSpace(a))
		if low == "--uninstall" || low == "--portable" {
			continue
		}
		out = append(out, a)
	}
	return out
}

func copyAndReplaceExe(srcPath, dstPath string) error {
	tmpPath := dstPath + ".new"
	src, err := os.Open(srcPath)
	if err != nil {
		return fmt.Errorf("membaca file sumber: %w", err)
	}
	defer src.Close()

	dst, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return fmt.Errorf("menyiapkan file sementara: %w", err)
	}
	if _, err := io.Copy(dst, src); err != nil {
		_ = dst.Close()
		_ = os.Remove(tmpPath)
		return fmt.Errorf("menyalin file aplikasi: %w", err)
	}
	if err := dst.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("menutup file sementara: %w", err)
	}

	var lastErr error
	for i := 0; i < 12; i++ {
		if err := os.Rename(tmpPath, dstPath); err == nil {
			return nil
		} else {
			lastErr = err
		}
		// Pada Windows, rename ke file yang sudah ada dapat gagal; hapus target jika sudah bebas lock.
		_ = os.Remove(dstPath)
		if err := os.Rename(tmpPath, dstPath); err == nil {
			return nil
		} else {
			lastErr = err
		}
		time.Sleep(250 * time.Millisecond)
	}
	_ = os.Remove(tmpPath)
	return fmt.Errorf("file aplikasi lama masih digunakan (%v). Tutup ILA Platform dari System Tray lalu coba lagi", lastErr)
}

func stopOtherConnectorInstances(timeout time.Duration) {
	// Kirim sinyal keluar bersih ke instance >= v1.4.4.
	notifyQuitExistingInstance()

	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		pids := findOtherConnectorPIDs()
		if len(pids) == 0 {
			return
		}
		// Beri kesempatan 1.5 detik untuk keluar halus; selebihnya paksa tutup agar versi lama (<= 1.4.3)
		// yang belum mengenali pesan QuitInstance tidak memblokir proses update.
		if time.Until(deadline) < timeout-1500*time.Millisecond {
			for _, pid := range pids {
				terminateProcessByPID(pid)
			}
		}
		time.Sleep(200 * time.Millisecond)
	}
}

func findOtherConnectorPIDs() []uint32 {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil
	}
	defer windows.CloseHandle(snap)

	selfPID := uint32(os.Getpid())
	var entry windows.ProcessEntry32
	entry.Size = uint32(unsafe.Sizeof(entry))
	if err := windows.Process32First(snap, &entry); err != nil {
		return nil
	}

	var pids []uint32
	for {
		if entry.ProcessID != selfPID {
			name := strings.ToLower(windows.UTF16ToString(entry.ExeFile[:]))
			if (strings.HasPrefix(name, "ilaconnector") || strings.HasPrefix(name, "ila-platform-desktop") || strings.HasPrefix(name, "rekaviaconnector")) && strings.HasSuffix(name, ".exe") {
				pids = append(pids, entry.ProcessID)
			}
		}
		if err := windows.Process32Next(snap, &entry); err != nil {
			break
		}
	}
	return pids
}

func terminateProcessByPID(pid uint32) {
	h, err := windows.OpenProcess(windows.PROCESS_TERMINATE|windows.SYNCHRONIZE, false, pid)
	if err != nil {
		return
	}
	defer windows.CloseHandle(h)
	_ = windows.TerminateProcess(h, 0)
	_, _ = windows.WaitForSingleObject(h, 1500)
}

// registerUninstallEntry mendaftarkan ILA Platform ke Settings -> Installed Apps / Control Panel (HKCU, tanpa Admin).
func registerUninstallEntry(exePath string) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, uninstallRegPath, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()

	sizeKB := uint32(18500)
	if st, statErr := os.Stat(exePath); statErr == nil && st.Size() > 0 {
		sizeKB = uint32(st.Size() / 1024)
	}

	_ = k.SetStringValue("DisplayName", "ILA Platform")
	_ = k.SetStringValue("DisplayVersion", desktopAppVersion)
	_ = k.SetStringValue("Publisher", "ILA Platform")
	_ = k.SetStringValue("InstallLocation", filepath.Dir(exePath))
	_ = k.SetStringValue("DisplayIcon", exePath+",0")
	_ = k.SetStringValue("UninstallString", fmt.Sprintf(`"%s" --uninstall`, exePath))
	_ = k.SetStringValue("QuietUninstallString", fmt.Sprintf(`"%s" --uninstall --quiet`, exePath))
	_ = k.SetDWordValue("NoModify", 1)
	_ = k.SetDWordValue("NoRepair", 1)
	_ = k.SetDWordValue("EstimatedSize", sizeKB)
	return nil
}

func removeUninstallEntry() {
	_ = registry.DeleteKey(registry.CURRENT_USER, uninstallRegPath)
}

func showInfoDialog(title, body string) {
	t, _ := syscall.UTF16PtrFromString(title)
	b, _ := syscall.UTF16PtrFromString(body)
	const mbOKIconInfoForeground = 0x00000040 | 0x00010000
	procMessageBoxW.Call(0, uintptr(unsafe.Pointer(b)), uintptr(unsafe.Pointer(t)), mbOKIconInfoForeground)
}

// runUninstall menghapus aplikasi ILA Platform secara bersih dari Windows (shortcut, startup, Installed Apps, dan folder aplikasi).
func runUninstall(quiet bool) error {
	if !quiet {
		ok := showConfirmDialog(
			"Hapus ILA Platform",
			"Apakah Anda yakin ingin menghapus ILA Platform Desktop dari perangkat ini?\n\nAkun broker dan riwayat trading Anda di server ILA Platform tetap aman.",
		)
		if !ok {
			return nil
		}
	}

	// 1. Tutup semua instance ILA Platform yang sedang berjalan.
	stopOtherConnectorInstances(4 * time.Second)

	// 2. Cabut Auto-Startup, entry Installed Apps, dan Shortcut Desktop/Start Menu.
	_ = setAutoStartup(false)
	removeUninstallEntry()
	if p := desktopShortcutPath(); p != "" {
		_ = os.Remove(p)
	}
	if p := startMenuShortcutPath(); p != "" {
		_ = os.Remove(p)
	}

	// 3. Jadwalkan penghapusan folder instalasi 2 detik setelah proses ini keluar agar .exe tidak terkunci.
	installDir, err := canonicalInstallDir()
	if err == nil && installDir != "" {
		cmdLine := fmt.Sprintf(`ping 127.0.0.1 -n 3 > nul & rmdir /s /q "%s"`, installDir)
		cmd := exec.Command("cmd.exe", "/C", cmdLine)
		cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
		if startErr := cmd.Start(); startErr != nil {
			return errors.New("gagal menjadwalkan pembersihan folder aplikasi: " + startErr.Error())
		}
	}

	if !quiet {
		showInfoDialog("ILA Platform", "ILA Platform Desktop berhasil dihapus dari perangkat ini.")
	}
	return nil
}
