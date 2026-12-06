//go:build windows

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"

	webview2 "github.com/jchv/go-webview2"

	"ila/backend/internal/desktopconnector/engine"
	"ila/backend/internal/desktopconnector/store"
)

type desktopAppSettings struct {
	AutoStartup        bool   `json:"auto_startup"`
	StartMinimized     bool   `json:"start_minimized"`
	HasDesktopShortcut bool   `json:"has_desktop_shortcut"`
	HasStartMenu       bool   `json:"has_start_menu"`
	ServerURL          string `json:"server_url"`
	AppVersion         string `json:"app_version"`
}

type desktopStatusPayload struct {
	Running   bool                  `json:"running"`
	Paused    bool                  `json:"paused"`
	ServerURL string                `json:"server_url"`
	DeviceID  string                `json:"device_id"`
	Accounts  []engine.WorkerStatus `json:"accounts"`
	Logs      []engine.LogEntry     `json:"logs"`
}

func runDesktopApp(ctx context.Context, cancel context.CancelFunc, dataDir string, vault *store.Vault, mgr *engine.Manager, startMinimizedFlag bool) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	snap := vault.Snapshot()
	// Pada jalankan pertama kali, buat shortcut Desktop & Start Menu sekali saja.
	if !snap.ShortcutsInitialized {
		_ = createShortcuts()
		_ = vault.MarkShortcutsInitialized()
	}

	w := webview2.NewWithOptions(webview2.WebViewOptions{
		Debug:     false,
		AutoFocus: true,
		DataPath:  filepath.Join(dataDir, "webview2"),
		WindowOptions: webview2.WindowOptions{
			Title:  "ILA Platform",
			Width:  1240,
			Height: 820,
			IconId: 1,
			Center: true,
		},
	})
	if w == nil {
		showErrorDialog(
			"ILA Platform",
			"Microsoft Edge WebView2 Runtime tidak ditemukan. Silakan pasang WebView2 Runtime dari Microsoft lalu buka kembali aplikasi ini.",
		)
		cancel()
		return
	}
	defer w.Destroy()

	allowedHost := "rekavia.com"
	if parsed, err := url.Parse(snap.ServerURL); err == nil && parsed.Hostname() != "" {
		allowedHost = strings.ToLower(parsed.Hostname())
	}

	hwnd := uintptr(w.Window())
	var tray *trayController

	shouldDeliverAlert := func(ev engine.AlertEvent) bool {
		prefs := vault.NotificationPrefs()
		if !prefs.Enabled {
			return false
		}
		tag := strings.ToLower(strings.TrimSpace(ev.Tag))
		urlPath := strings.ToLower(strings.TrimSpace(ev.URL))
		if strings.HasPrefix(tag, "test:") || strings.HasPrefix(tag, "update:") {
			return true
		}
		if strings.HasPrefix(tag, "conn:") || strings.HasPrefix(tag, "mt5:") || strings.HasPrefix(tag, "connector:") {
			return prefs.Connection
		}
		if strings.HasPrefix(tag, "ila-pos-") || strings.HasPrefix(tag, "pos-") || strings.Contains(urlPath, "/posisi") || strings.Contains(urlPath, "/jurnal") {
			return prefs.Positions
		}
		return prefs.Signals
	}

	toasts := newDesktopToastManager(
		func(_ string) {
			if tray != nil {
				tray.showMainWindow()
			}
		},
		func() bool {
			return vault.NotificationPrefs().Sound
		},
	)
	mgr.SetAlertHandler(func(ev engine.AlertEvent) {
		if shouldDeliverAlert(ev) {
			toasts.Show(ev)
		}
	})

	bridge := newMT5Bridge(allowedHost, nil, func(ev engine.AlertEvent) {
		if shouldDeliverAlert(ev) {
			toasts.Show(ev)
		}
	})
	go bridge.Run(ctx)

	quitClean := func() {
		bridge.Stop()
		toasts.Stop()
		if tray != nil {
			tray.exiting.Store(true)
			tray.removeIcon()
		}
		cancel()
		w.Terminate()
	}

	updaterTokens := func() []string {
		s := vault.Snapshot()
		seen := make(map[string]struct{}, len(s.Accounts))
		out := make([]string, 0, len(s.Accounts))
		// Prioritaskan token dari akun yang aktif terlebih dahulu.
		for _, onlyEnabled := range []bool{true, false} {
			for _, acc := range s.Accounts {
				if acc.Enabled != onlyEnabled {
					continue
				}
				tok := strings.TrimSpace(acc.ConnectorToken)
				if tok == "" {
					continue
				}
				if _, dup := seen[tok]; dup {
					continue
				}
				seen[tok] = struct{}{}
				out = append(out, tok)
			}
		}
		return out
	}

	updater := newDesktopUpdater(dataDir, snap.ServerURL, nil, updaterTokens, func(version string) {
		if tray != nil {
			tray.updateTooltip("ILA Platform — Update v" + version + " siap")
		}
		toasts.Show(engine.AlertEvent{
			Title: "Pembaruan Siap (v" + version + ")",
			Body:  "ILA Platform v" + version + " sudah terunduh. Klik Restart untuk Update.",
			Level: "info",
			URL:   "/app/akun",
			Tag:   "update:" + version,
		})
	})
	updater.Start(ctx)

	tray = installTray(hwnd, trayCallbacks{
		isPaused: func() bool { return mgr.Paused() },
		togglePaused: func() {
			mgr.SetPaused(!mgr.Paused())
		},
		isAutoStart: func() bool { return isAutoStartupEnabled() },
		toggleAutoStart: func() {
			_ = setAutoStartup(!isAutoStartupEnabled())
		},
		isStartMin: func() bool { return vault.Snapshot().StartMinimized },
		toggleStartMin: func() {
			_ = vault.SetStartMinimized(!vault.Snapshot().StartMinimized)
		},
		createShortcuts: func() {
			_ = createShortcuts()
		},
		listAccounts: func() []engine.WorkerStatus {
			list := mgr.Statuses()
			if mt5List := bridge.ActiveStatuses(); len(mt5List) > 0 {
				list = append(list, mt5List...)
			}
			return list
		},
		updateMenuLabel: func() string {
			st := updater.State()
			if st.Status == "ready" && st.LatestVersion != "" {
				return "Restart untuk Update (v" + st.LatestVersion + ")"
			}
			if st.Status == "downloading" {
				return fmt.Sprintf("Mengunduh Update (%d%%)...", st.Progress)
			}
			return "Cek Pembaruan"
		},
		onUpdateAction: func() {
			st := updater.State()
			if st.Status == "ready" {
				if err := updater.ApplyAndRestart(quitClean); err != nil {
					tray.showBalloon("Gagal Memasang Update", err.Error())
				}
				return
			}
			go func() {
				res := updater.CheckAndDownload(ctx)
				if res.Status == "up_to_date" && tray != nil {
					tray.showBalloon("ILA Platform", "Aplikasi sudah memakai versi terbaru (v"+desktopAppVersion+").")
				}
			}()
		},
		onQuit: quitClean,
	})
	defer tray.removeIcon()

	// Pastikan penutupan dari sinyal OS juga menghentikan loop WebView2 bersih.
	go func() {
		<-ctx.Done()
		w.Terminate()
	}()

	// Bind RPC internal yang dibungkus aman oleh window.RekaviaDesktop (hanya pada origin tepercaya).
	_ = w.Bind("__ilaGetStatus", func() string {
		s := vault.Snapshot()
		b, _ := json.Marshal(desktopStatusPayload{
			Running:   true,
			Paused:    mgr.Paused(),
			ServerURL: s.ServerURL,
			DeviceID:  s.DeviceID,
			Accounts:  mgr.Statuses(),
			Logs:      mgr.Logs(),
		})
		return string(b)
	})

	_ = w.Bind("__ilaSetPaused", func(paused bool) bool {
		mgr.SetPaused(paused)
		if paused {
			tray.updateTooltip("ILA Platform — Dijeda")
		} else {
			tray.updateTooltip("ILA Platform — Konektor Aktif")
		}
		return mgr.Paused()
	})

	_ = w.Bind("__ilaUpsertAccount", func(rawJSON string) string {
		var cfg store.AccountConfig
		if err := json.Unmarshal([]byte(rawJSON), &cfg); err != nil {
			return fmt.Sprintf(`{"ok":false,"error":%q}`, err.Error())
		}
		saved, err := vault.UpsertAccount(cfg)
		if err != nil {
			return fmt.Sprintf(`{"ok":false,"error":%q}`, err.Error())
		}
		mgr.Reload()
		out, _ := json.Marshal(map[string]any{
			"ok": true,
			"account": map[string]any{
				"id":          saved.ID,
				"label":       saved.Label,
				"broker_type": saved.BrokerType,
				"enabled":     saved.Enabled,
			},
		})
		return string(out)
	})

	_ = w.Bind("__ilaDeleteAccount", func(id string) string {
		if err := vault.DeleteAccount(strings.TrimSpace(id)); err != nil {
			return fmt.Sprintf(`{"ok":false,"error":%q}`, err.Error())
		}
		mgr.Reload()
		return `{"ok":true}`
	})

	_ = w.Bind("__ilaGetSettings", func() string {
		s := vault.Snapshot()
		b, _ := json.Marshal(desktopAppSettings{
			AutoStartup:        isAutoStartupEnabled(),
			StartMinimized:     s.StartMinimized,
			HasDesktopShortcut: hasDesktopShortcut(),
			HasStartMenu:       hasStartMenuShortcut(),
			ServerURL:          s.ServerURL,
			AppVersion:         desktopAppVersion,
		})
		return string(b)
	})
	_ = w.Bind("__ilaGetUpdateState", func() string {
		b, _ := json.Marshal(updater.State())
		return string(b)
	})
	_ = w.Bind("__ilaCheckForUpdates", func() string {
		st := updater.CheckAndDownload(ctx)
		b, _ := json.Marshal(st)
		return string(b)
	})
	_ = w.Bind("__ilaRestartToUpdate", func() string {
		if err := updater.ApplyAndRestart(quitClean); err != nil {
			return fmt.Sprintf(`{"ok":false,"error":%q}`, err.Error())
		}
		return `{"ok":true}`
	})

	_ = w.Bind("__ilaSetAutoStartup", func(enabled bool) string {
		if err := setAutoStartup(enabled); err != nil {
			return fmt.Sprintf(`{"ok":false,"error":%q}`, err.Error())
		}
		return fmt.Sprintf(`{"ok":true,"auto_startup":%t}`, isAutoStartupEnabled())
	})

	_ = w.Bind("__ilaSetStartMinimized", func(enabled bool) string {
		if err := vault.SetStartMinimized(enabled); err != nil {
			return fmt.Sprintf(`{"ok":false,"error":%q}`, err.Error())
		}
		return fmt.Sprintf(`{"ok":true,"start_minimized":%t}`, enabled)
	})

	_ = w.Bind("__ilaCreateShortcuts", func() string {
		if err := createShortcuts(); err != nil {
			return fmt.Sprintf(`{"ok":false,"error":%q}`, err.Error())
		}
		return `{"ok":true}`
	})

	_ = w.Bind("__ilaOpenExternal", func(rawURL string) bool {
		u, err := url.Parse(strings.TrimSpace(rawURL))
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") {
			return false
		}
		cmd := exec.Command("rundll32", "url.dll,FileProtocolHandler", u.String())
		cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
		return cmd.Start() == nil
	})

	_ = w.Bind("__ilaDiscoverMT5", func() string {
		res := DiscoverMT5Terminals()
		b, _ := json.Marshal(res)
		return string(b)
	})

	_ = w.Bind("__ilaBrowseMT5Folder", func() string {
		dir, cancelled, err := BrowseMT5Folder()
		if err != nil {
			b, _ := json.Marshal(map[string]any{"ok": false, "error": err.Error()})
			return string(b)
		}
		if cancelled {
			return `{"ok":false,"cancelled":true}`
		}
		term, err := InspectMT5Portable(dir)
		if err != nil {
			b, _ := json.Marshal(map[string]any{"ok": false, "error": err.Error()})
			return string(b)
		}
		b, _ := json.Marshal(map[string]any{"ok": true, "terminal": term})
		return string(b)
	})

	_ = w.Bind("__ilaInstallMT5", func(rawJSON string) string {
		var payload MT5InstallPayload
		if err := json.Unmarshal([]byte(rawJSON), &payload); err != nil {
			b, _ := json.Marshal(MT5InstallResult{OK: false, Error: "Payload konfigurasi MT5 tidak valid: " + err.Error()})
			return string(b)
		}
		if strings.TrimSpace(payload.ServerURL) == "" {
			payload.ServerURL = vault.Snapshot().ServerURL
		}
		res := InstallMT5EA(ctx, payload, allowedHost)
		b, _ := json.Marshal(res)
		return string(b)
	})

	_ = w.Bind("__ilaGetNotificationPrefs", func() string {
		b, _ := json.Marshal(vault.NotificationPrefs())
		return string(b)
	})

	_ = w.Bind("__ilaSetNotificationPrefs", func(rawJSON string) string {
		prefs := vault.NotificationPrefs()
		if err := json.Unmarshal([]byte(rawJSON), &prefs); err != nil {
			return fmt.Sprintf(`{"ok":false,"error":%q}`, err.Error())
		}
		if err := vault.SetNotificationPrefs(prefs); err != nil {
			return fmt.Sprintf(`{"ok":false,"error":%q}`, err.Error())
		}
		out, _ := json.Marshal(map[string]any{"ok": true, "prefs": prefs})
		return string(out)
	})

	_ = w.Bind("__ilaSendTestNotification", func() string {
		toasts.Show(engine.AlertEvent{
			Title: "Tes Notifikasi Desktop",
			Body:  "Notifikasi ILA Platform aktif dan siap menerima alert trading serta status broker.",
			Level: "success",
			URL:   "/app/pengaturan/notifikasi",
			Tag:   "test:desktop",
		})
		return `{"ok":true}`
	})

	_ = w.Bind("__ilaQuitApp", func() {
		quitClean()
	})

	// Ekspos window.RekaviaDesktop HANYA pada host server tepercaya; hapus binding global
	// pada halaman eksternal (mis. halaman login OAuth cTrader).
	initScript := fmt.Sprintf(`(function(){
		var host = (window.location && window.location.hostname || '').toLowerCase();
		var trusted = (host === %q || host === 'rekavia.com' || host === 'localhost' || host === '127.0.0.1');
		var fns = ['__ilaGetStatus','__ilaSetPaused','__ilaUpsertAccount','__ilaDeleteAccount','__ilaGetSettings','__ilaSetAutoStartup','__ilaSetStartMinimized','__ilaCreateShortcuts','__ilaOpenExternal','__ilaQuitApp','__ilaGetUpdateState','__ilaCheckForUpdates','__ilaRestartToUpdate','__ilaDiscoverMT5','__ilaBrowseMT5Folder','__ilaInstallMT5','__ilaGetNotificationPrefs','__ilaSetNotificationPrefs','__ilaSendTestNotification'];
		if (!trusted) {
			fns.forEach(function(k){ try { delete window[k]; } catch(e){} });
			return;
		}
		var refs = {};
		fns.forEach(function(k){ refs[k] = window[k]; try { delete window[k]; } catch(e){} });
		Object.defineProperty(window, 'RekaviaDesktop', {
			configurable: false,
			writable: false,
			value: Object.freeze({
				isDesktopApp: function(){ return true; },
				getStatus: function(){ return refs.__ilaGetStatus().then(function(s){ return JSON.parse(s); }); },
				setPaused: function(p){ return refs.__ilaSetPaused(!!p); },
				upsertAccount: function(obj){ return refs.__ilaUpsertAccount(typeof obj === 'string' ? obj : JSON.stringify(obj)).then(function(s){ return JSON.parse(s); }); },
				deleteAccount: function(id){ return refs.__ilaDeleteAccount(String(id || '')).then(function(s){ return JSON.parse(s); }); },
				getSettings: function(){ return refs.__ilaGetSettings().then(function(s){ return JSON.parse(s); }); },
				setAutoStartup: function(v){ return refs.__ilaSetAutoStartup(!!v).then(function(s){ return JSON.parse(s); }); },
				setStartMinimized: function(v){ return refs.__ilaSetStartMinimized(!!v).then(function(s){ return JSON.parse(s); }); },
				createShortcuts: function(){ return refs.__ilaCreateShortcuts().then(function(s){ return JSON.parse(s); }); },
				openExternal: function(u){ return refs.__ilaOpenExternal(String(u || '')); },
				quitApp: function(){ return refs.__ilaQuitApp(); },
				getUpdateState: function(){ return refs.__ilaGetUpdateState().then(function(s){ return JSON.parse(s); }); },
				checkForUpdates: function(){ return refs.__ilaCheckForUpdates().then(function(s){ return JSON.parse(s); }); },
				restartToUpdate: function(){ return refs.__ilaRestartToUpdate().then(function(s){ return JSON.parse(s); }); },
				discoverMT5: function(){ return refs.__ilaDiscoverMT5().then(function(s){ return JSON.parse(s); }); },
				browseMT5Folder: function(){ return refs.__ilaBrowseMT5Folder().then(function(s){ return JSON.parse(s); }); },
				installMT5: function(obj){ return refs.__ilaInstallMT5(typeof obj === 'string' ? obj : JSON.stringify(obj)).then(function(s){ return JSON.parse(s); }); },
				getNotificationPrefs: function(){ return refs.__ilaGetNotificationPrefs().then(function(s){ return JSON.parse(s); }); },
				setNotificationPrefs: function(obj){ return refs.__ilaSetNotificationPrefs(typeof obj === 'string' ? obj : JSON.stringify(obj)).then(function(s){ return JSON.parse(s); }); },
				sendTestNotification: function(){ return refs.__ilaSendTestNotification().then(function(s){ return JSON.parse(s); }); }
			})
		});
	})();`, allowedHost)

	w.Init(initScript)

	targetURL := strings.TrimRight(snap.ServerURL, "/") + "/app/"
	w.Navigate(targetURL)

	if startMinimizedFlag || snap.StartMinimized {
		tray.hideMainWindow()
	}

	w.Run()
}
