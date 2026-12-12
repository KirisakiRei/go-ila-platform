//go:build windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows/registry"
)

const (
	autoRunKeyPath   = `Software\Microsoft\Windows\CurrentVersion\Run`
	autoRunValueName = "ILAPlatformConnector"
	shortcutFileName = "ILA Platform.lnk"
)

var (
	modUser32              = syscall.NewLazyDLL("user32.dll")
	procMessageBoxW        = modUser32.NewProc("MessageBoxW")
	procRegisterWindowMsgW = modUser32.NewProc("RegisterWindowMessageW")
	procPostMessageW       = modUser32.NewProc("PostMessageW")
)

const hwndBroadcast = 0xffff

func showWindowMessageID() uint32 {
	name, _ := syscall.UTF16PtrFromString("ILAPlatform_ShowMainWindow")
	r, _, _ := procRegisterWindowMsgW.Call(uintptr(unsafe.Pointer(name)))
	return uint32(r)
}

func quitInstanceMessageID() uint32 {
	name, _ := syscall.UTF16PtrFromString("ILAPlatform_QuitInstance")
	r, _, _ := procRegisterWindowMsgW.Call(uintptr(unsafe.Pointer(name)))
	return uint32(r)
}

// notifyExistingInstance memberi sinyal ke instance yang sedang berjalan di System Tray
// agar langsung menampilkan kembali jendela ILA Platform ke depan layar.
func notifyExistingInstance() {
	msg := showWindowMessageID()
	if msg != 0 {
		procPostMessageW.Call(hwndBroadcast, uintptr(msg), 0, 0)
	}
}

// notifyQuitExistingInstance meminta instance ILA Platform yang aktif keluar secara halus
// sebelum installer menimpa file executable.
func notifyQuitExistingInstance() {
	msg := quitInstanceMessageID()
	if msg != 0 {
		procPostMessageW.Call(hwndBroadcast, uintptr(msg), 0, 0)
	}
}

func showErrorDialog(title, body string) {
	t, _ := syscall.UTF16PtrFromString(title)
	b, _ := syscall.UTF16PtrFromString(body)
	const mbOKIconErrorForeground = 0x00000010 | 0x00010000
	procMessageBoxW.Call(0, uintptr(unsafe.Pointer(b)), uintptr(unsafe.Pointer(t)), mbOKIconErrorForeground)
}

func showConfirmDialog(title, body string) bool {
	t, _ := syscall.UTF16PtrFromString(title)
	b, _ := syscall.UTF16PtrFromString(body)
	const (
		mbYesNo              = 0x00000004
		mbIconQuestion       = 0x00000020
		mbSetForeground      = 0x00010000
		idYes           uint = 6
	)
	r, _, _ := procMessageBoxW.Call(0, uintptr(unsafe.Pointer(b)), uintptr(unsafe.Pointer(t)), mbYesNo|mbIconQuestion|mbSetForeground)
	return uint(r) == idYes
}

func currentExePath() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	return filepath.Abs(exe)
}

func readAutoStartupCommand() string {
	k, err := registry.OpenKey(registry.CURRENT_USER, autoRunKeyPath, registry.QUERY_VALUE)
	if err != nil {
		return ""
	}
	defer k.Close()
	val, _, err := k.GetStringValue(autoRunValueName)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(val)
}

// isAutoStartupEnabled memeriksa apakah aplikasi terdaftar pada Windows Startup (HKCU, tanpa Admin).
func isAutoStartupEnabled() bool {
	return readAutoStartupCommand() != ""
}

// setAutoStartup mendaftarkan atau mencabut auto-startup Windows di HKCU\...\Run.
func setAutoStartup(enabled bool) error {
	exe, err := currentExePath()
	if err != nil {
		return err
	}
	return setAutoStartupForExe(enabled, exe)
}

func setAutoStartupForExe(enabled bool, exePath string) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, autoRunKeyPath, registry.SET_VALUE)
	if err != nil {
		return fmt.Errorf("membuka registry startup: %w", err)
	}
	defer k.Close()

	if !enabled {
		err := k.DeleteValue(autoRunValueName)
		if err == registry.ErrNotExist {
			return nil
		}
		return err
	}

	cmdLine := fmt.Sprintf(`"%s" --minimized`, exePath)
	return k.SetStringValue(autoRunValueName, cmdLine)
}

func desktopShortcutPath() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	// Hormati folder OneDrive Desktop bila ada, selain itu gunakan Desktop standar.
	if oneDrive := os.Getenv("OneDrive"); oneDrive != "" {
		odDesktop := filepath.Join(oneDrive, "Desktop")
		if st, err := os.Stat(odDesktop); err == nil && st.IsDir() {
			return filepath.Join(odDesktop, shortcutFileName)
		}
	}
	return filepath.Join(home, "Desktop", shortcutFileName)
}

func startMenuShortcutPath() string {
	appData := os.Getenv("APPDATA")
	if appData == "" {
		return ""
	}
	return filepath.Join(appData, "Microsoft", "Windows", "Start Menu", "Programs", shortcutFileName)
}

func hasDesktopShortcut() bool {
	p := desktopShortcutPath()
	if p == "" {
		return false
	}
	_, err := os.Stat(p)
	return err == nil
}

func hasStartMenuShortcut() bool {
	p := startMenuShortcutPath()
	if p == "" {
		return false
	}
	_, err := os.Stat(p)
	return err == nil
}

func psQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "''") + "'"
}

// createShortcuts membuat shortcut "ILA Platform" di Desktop dan Start Menu dengan icon tertanam.
func createShortcuts() error {
	exe, err := currentExePath()
	if err != nil {
		return err
	}
	return createShortcutsForExe(exe)
}

func createShortcutsForExe(exe string) error {
	workDir := filepath.Dir(exe)

	targets := []string{}
	if p := desktopShortcutPath(); p != "" {
		targets = append(targets, p)
	}
	if p := startMenuShortcutPath(); p != "" {
		targets = append(targets, p)
	}
	if len(targets) == 0 {
		return fmt.Errorf("folder Desktop/Start Menu tidak ditemukan")
	}

	var b strings.Builder
	b.WriteString("$ws = New-Object -ComObject WScript.Shell; ")
	for _, lnk := range targets {
		b.WriteString("$s = $ws.CreateShortcut(" + psQuote(lnk) + "); ")
		b.WriteString("$s.TargetPath = " + psQuote(exe) + "; ")
		b.WriteString("$s.WorkingDirectory = " + psQuote(workDir) + "; ")
		b.WriteString("$s.IconLocation = " + psQuote(exe+",0") + "; ")
		b.WriteString("$s.Description = 'ILA Platform Desktop & Local Connector'; ")
		b.WriteString("$s.Save(); ")
	}

	cmd := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", b.String())
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("gagal membuat shortcut: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}
