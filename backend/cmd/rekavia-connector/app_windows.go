//go:build windows

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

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

func runDesktopApp(ctx context.Context, cancel context.CancelFunc, dataDir string, vault *store.Vault, mgr *engine.Manager, logs *engine.RingLog, startMinimizedFlag bool) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	// Pastikan Microsoft Edge WebView2 Runtime 64-bit tersedia SEBELUM membuat
	// jendela WebView2 agar tidak pernah muncul jendela putih kosong di RDP/Server.
	if !ensureWebView2Runtime(ctx, logs) {
		cancel()
		return
	}

	webviewDataDir := filepath.Join(dataDir, "webview2")
	if err := os.MkdirAll(webviewDataDir, 0o755); err != nil {
		if logs != nil {
			logs.Add("error", "system", "Gagal menyiapkan folder data WebView2: "+err.Error())
		}
		showErrorDialog(
			"ILA Platform",
			"Gagal menyiapkan folder tampilan lokal aplikasi. Pastikan perangkat memiliki ruang penyimpanan cukup dan izin akses folder pengguna tidak dibatasi.",
		)
		cancel()
		return
	}

	snap := vault.Snapshot()
	// Pada jalankan pertama kali, buat shortcut Desktop & Start Menu di background
	// agar jendela WebView2 langsung terbuka tanpa terblokir PowerShell.
	if !snap.ShortcutsInitialized {
		go func() {
			if err := createShortcuts(); err == nil {
				_ = vault.MarkShortcutsInitialized()
			}
		}()
	}

	w := webview2.NewWithOptions(webview2.WebViewOptions{
		Debug:     false,
		AutoFocus: true,
		DataPath:  webviewDataDir,
		WindowOptions: webview2.WindowOptions{
			Title:  "ILA Platform",
			Width:  1240,
			Height: 820,
			IconId: 1,
			Center: true,
		},
	})
	if w == nil {
		if logs != nil {
			logs.Add("error", "system", "webview2.NewWithOptions mengembalikan nil pada "+webviewDataDir)
		}
		offerManualWebView2Download("Tampilan ILA Platform gagal dimuat meskipun WebView2 telah diperiksa. Coba pasang ulang WebView2 Runtime versi 64-bit atau jalankan ulang aplikasi.")
		cancel()
		return
	}
	defer w.Destroy()

	allowedHost := "app.ilatrading.com"
	if parsed, err := url.Parse(snap.ServerURL); err == nil && parsed.Hostname() != "" {
		allowedHost = strings.ToLower(parsed.Hostname())
	}

	hwnd := uintptr(w.Window())
	var tray *trayController
	var appClosing atomic.Bool
	var quitOnce sync.Once
	defer appClosing.Store(true)

	dispatchUI := func(fn func()) {
		if appClosing.Load() {
			return
		}
		w.Dispatch(fn)
	}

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
			dispatchUI(func() {
				if tray != nil {
					tray.showMainWindow()
				}
			})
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

	// Jalankan terminal MT5 yang auto-launch-nya aktif sekali saat Desktop startup
	// setelah jeda singkat agar local bridge dan jaringan siap.
	go func() {
		select {
		case <-ctx.Done():
			return
		case <-time.After(4 * time.Second):
		}
		entries := vault.Snapshot().MT5AutoLaunch
		if len(entries) == 0 {
			return
		}
		bridge.writeAlive()
		autoLaunchConfiguredMT5(entries, nil, nil)
	}()

	quitClean := func() {
		quitOnce.Do(func() {
			appClosing.Store(true)
			bridge.Stop()
			toasts.Stop()
			cancel()
			w.Dispatch(func() {
				if tray != nil {
					tray.exiting.Store(true)
					tray.removeIcon()
				}
				w.Terminate()
			})
		})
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
		dispatchUI(func() {
			if tray != nil {
				tray.updateTooltip("ILA Platform — Update v" + version + " siap")
			}
		})
		toasts.Show(engine.AlertEvent{
			Title: "Pembaruan Siap (v" + version + ")",
			Body:  "ILA Platform v" + version + " siap dipasang. Klik Pasang Update untuk mulai ulang.",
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
			go func() {
				_ = setAutoStartup(!isAutoStartupEnabled())
			}()
		},
		isStartMin: func() bool { return vault.Snapshot().StartMinimized },
		toggleStartMin: func() {
			go func() {
				_ = vault.SetStartMinimized(!vault.Snapshot().StartMinimized)
			}()
		},
		createShortcuts: func() {
			go func() {
				_ = createShortcuts()
			}()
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
				return "Pasang Update v" + st.LatestVersion
			}
			if st.Status == "downloading" {
				return fmt.Sprintf("Mengunduh Update (%d%%)...", st.Progress)
			}
			return "Cek Pembaruan"
		},
		onUpdateAction: func() {
			st := updater.State()
			if st.Status == "ready" {
				go func() {
					if err := updater.ApplyAndRestart(quitClean); err != nil {
						if logs != nil {
							logs.Add("error", "Updater", "Gagal memasang pembaruan: "+err.Error())
						}
						dispatchUI(func() {
							if tray != nil {
								tray.showBalloon("Gagal Memasang Update", "Pembaruan belum dapat dipasang sekarang. Coba mulai ulang aplikasi lalu ulangi.")
							}
						})
					}
				}()
				return
			}
			go func() {
				res := updater.CheckAndDownload(ctx)
				if res.Status == "up_to_date" {
					dispatchUI(func() {
						if tray != nil {
							tray.showBalloon("ILA Platform", "Aplikasi sudah memakai versi terbaru (v"+desktopAppVersion+").")
						}
					})
				}
			}()
		},
		onQuit: quitClean,
	})
	defer tray.removeIcon()

	// Pastikan penutupan dari sinyal OS juga menghentikan loop WebView2 dari UI thread.
	go func() {
		<-ctx.Done()
		quitClean()
	}()

	rpcFail := func(contextLabel, userMsg string, err error) map[string]any {
		if err != nil && logs != nil {
			logs.Add("error", "system", contextLabel+": "+err.Error())
		}
		return map[string]any{"ok": false, "error": userMsg}
	}

	// Semua RPC dijalankan asinkron pada goroutine terpisah agar UI thread Win32
	// tidak pernah terblokir (mencegah status Windows "Not Responding").
	handleRPC := func(method string, arg string) (any, error) {
		switch method {
		case "getStatus":
			s := vault.Snapshot()
			return desktopStatusPayload{
				Running:   true,
				Paused:    mgr.Paused(),
				ServerURL: s.ServerURL,
				DeviceID:  s.DeviceID,
				Accounts:  mgr.Statuses(),
				Logs:      mgr.Logs(),
			}, nil

		case "setPaused":
			paused := arg == "true"
			mgr.SetPaused(paused)
			dispatchUI(func() {
				if tray == nil {
					return
				}
				if paused {
					tray.updateTooltip("ILA Platform — Dijeda")
				} else {
					tray.updateTooltip("ILA Platform — Konektor Aktif")
				}
			})
			return mgr.Paused(), nil

		case "upsertAccount":
			var cfg store.AccountConfig
			if err := json.Unmarshal([]byte(arg), &cfg); err != nil {
				return rpcFail("upsertAccount unmarshal", "Data akun konektor tidak valid.", err), nil
			}
			saved, err := vault.UpsertAccount(cfg)
			if err != nil {
				return rpcFail("upsertAccount save", "Gagal menyimpan data akun konektor. Coba lagi.", err), nil
			}
			mgr.Reload()
			return map[string]any{
				"ok": true,
				"account": map[string]any{
					"id":          saved.ID,
					"label":       saved.Label,
					"broker_type": saved.BrokerType,
					"enabled":     saved.Enabled,
				},
			}, nil

		case "deleteAccount":
			if err := vault.DeleteAccount(strings.TrimSpace(arg)); err != nil {
				return rpcFail("deleteAccount", "Gagal menghapus akun konektor. Coba lagi.", err), nil
			}
			mgr.Reload()
			return map[string]any{"ok": true}, nil

		case "getSettings":
			s := vault.Snapshot()
			return desktopAppSettings{
				AutoStartup:        isAutoStartupEnabled(),
				StartMinimized:     s.StartMinimized,
				HasDesktopShortcut: hasDesktopShortcut(),
				HasStartMenu:       hasStartMenuShortcut(),
				ServerURL:          s.ServerURL,
				AppVersion:         desktopAppVersion,
			}, nil

		case "getUpdateState":
			return updater.State(), nil

		case "checkForUpdates":
			return updater.CheckAndDownload(ctx), nil

		case "restartToUpdate":
			if err := updater.ApplyAndRestart(quitClean); err != nil {
				return rpcFail("restartToUpdate", "Pembaruan belum dapat dipasang sekarang. Coba mulai ulang aplikasi lalu ulangi.", err), nil
			}
			return map[string]any{"ok": true}, nil

		case "setAutoStartup":
			enabled := arg == "true"
			if err := setAutoStartup(enabled); err != nil {
				return rpcFail("setAutoStartup", "Gagal mengubah pengaturan jalankan otomatis saat Windows mulai.", err), nil
			}
			return map[string]any{"ok": true, "auto_startup": isAutoStartupEnabled()}, nil

		case "setStartMinimized":
			enabled := arg == "true"
			if err := vault.SetStartMinimized(enabled); err != nil {
				return rpcFail("setStartMinimized", "Gagal menyimpan pengaturan mulai di background.", err), nil
			}
			return map[string]any{"ok": true, "start_minimized": enabled}, nil

		case "createShortcuts":
			if err := createShortcuts(); err != nil {
				return rpcFail("createShortcuts", "Gagal membuat pintasan Desktop atau Start Menu. Periksa izin folder pengguna lalu coba lagi.", err), nil
			}
			return map[string]any{"ok": true}, nil

		case "openExternal":
			u, err := url.Parse(strings.TrimSpace(arg))
			if err != nil || (u.Scheme != "https" && u.Scheme != "http") {
				return false, nil
			}
			cmd := exec.Command("rundll32", "url.dll,FileProtocolHandler", u.String())
			cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
			return cmd.Start() == nil, nil

		case "discoverMT5":
			return DiscoverMT5Terminals(), nil

		case "discoverMT4":
			return DiscoverMT4Terminals(), nil

		case "browseMT5Folder":
			dir, cancelled, err := BrowseMT5Folder()
			if err != nil {
				return rpcFail("browseMT5Folder", "Gagal membuka jendela pemilih folder Windows. Silakan coba lagi.", err), nil
			}
			if cancelled {
				return map[string]any{"ok": false, "cancelled": true}, nil
			}
			term, err := InspectMT5Portable(dir)
			if err != nil {
				return map[string]any{"ok": false, "error": err.Error()}, nil
			}
			return map[string]any{"ok": true, "terminal": term}, nil

		case "browseMT4Folder":
			dir, cancelled, err := BrowseMT4Folder()
			if err != nil {
				return rpcFail("browseMT4Folder", "Gagal membuka jendela pemilih folder Windows. Silakan coba lagi.", err), nil
			}
			if cancelled {
				return map[string]any{"ok": false, "cancelled": true}, nil
			}
			term, err := InspectMT4Portable(dir)
			if err != nil {
				return map[string]any{"ok": false, "error": err.Error()}, nil
			}
			return map[string]any{"ok": true, "terminal": term}, nil

		case "installMT5", "installMT4":
			var payload MT5InstallPayload
			if err := json.Unmarshal([]byte(arg), &payload); err != nil {
				if logs != nil {
					logs.Add("error", "system", method+" unmarshal: "+err.Error())
				}
				return MT5InstallResult{OK: false, Error: "Data konfigurasi pemasangan MetaTrader tidak valid."}, nil
			}
			if method == "installMT4" {
				payload.Platform = "mt4"
			}
			payload.Platform = normalizeMetaTraderPlatform(payload.Platform)
			if strings.TrimSpace(payload.ServerURL) == "" {
				payload.ServerURL = vault.Snapshot().ServerURL
			}
			bridge.writeAlive()
			res := InstallMetaTraderEA(ctx, payload, allowedHost)
			if res.OK && strings.TrimSpace(payload.AccountID) != "" {
				enabled := true
				if payload.AutoLaunch != nil {
					enabled = *payload.AutoLaunch
				} else {
					for _, cur := range vault.Snapshot().MT5AutoLaunch {
						if cur.AccountID == strings.TrimSpace(payload.AccountID) {
							enabled = cur.Enabled
							break
						}
					}
				}
				_ = vault.UpsertMT5AutoLaunch(store.MT5AutoLaunchEntry{
					AccountID:  strings.TrimSpace(payload.AccountID),
					Platform:   payload.Platform,
					InstallDir: strings.TrimSpace(payload.InstallDir),
					DataDir:    strings.TrimSpace(payload.DataDir),
					Portable:   payload.Portable,
					Enabled:    enabled,
				})
			}
			return res, nil

		case "getMT5AutoLaunch":
			return vault.Snapshot().MT5AutoLaunch, nil

		case "setMT5AutoLaunch":
			var req struct {
				AccountID string `json:"account_id"`
				Enabled   bool   `json:"enabled"`
			}
			if err := json.Unmarshal([]byte(arg), &req); err != nil || strings.TrimSpace(req.AccountID) == "" {
				return map[string]any{"ok": false, "error": "Payload auto-launch MT5 tidak valid"}, nil
			}
			entry, found, err := vault.SetMT5AutoLaunchEnabled(req.AccountID, req.Enabled)
			if err != nil {
				return rpcFail("setMT5AutoLaunch", "Gagal menyimpan pengaturan auto-launch MT5.", err), nil
			}
			if !found {
				if term := findMT5TerminalByAccountPreset(req.AccountID); term != nil {
					entry = store.MT5AutoLaunchEntry{
						AccountID:  strings.TrimSpace(req.AccountID),
						Platform:   normalizeMetaTraderPlatform(term.Platform),
						InstallDir: term.InstallDir,
						DataDir:    term.DataDir,
						Portable:   term.Portable,
						Enabled:    req.Enabled,
					}
					if err := vault.UpsertMT5AutoLaunch(entry); err != nil {
						return rpcFail("upsertMT5AutoLaunch", "Gagal menyimpan folder MT5 untuk auto-launch.", err), nil
					}
					return map[string]any{"ok": true, "entry": entry}, nil
				}
				return map[string]any{
					"ok":            false,
					"needs_install": true,
					"error":         "Folder MT5 untuk akun ini belum tersimpan. Klik Pasang ke MT5 sekali terlebih dahulu.",
				}, nil
			}
			return map[string]any{"ok": true, "entry": entry}, nil

		case "getNotificationPrefs":
			return vault.NotificationPrefs(), nil

		case "setNotificationPrefs":
			prefs := vault.NotificationPrefs()
			if err := json.Unmarshal([]byte(arg), &prefs); err != nil {
				return rpcFail("setNotificationPrefs unmarshal", "Pengaturan notifikasi tidak valid.", err), nil
			}
			if err := vault.SetNotificationPrefs(prefs); err != nil {
				return rpcFail("setNotificationPrefs save", "Gagal menyimpan pengaturan notifikasi.", err), nil
			}
			return map[string]any{"ok": true, "prefs": prefs}, nil

		case "sendTestNotification":
			toasts.Show(engine.AlertEvent{
				Title: "Tes Notifikasi Desktop",
				Body:  "Notifikasi ILA Platform aktif dan siap menerima alert trading serta status broker.",
				Level: "success",
				URL:   "/app/pengaturan/notifikasi",
				Tag:   "test:desktop",
			})
			return map[string]any{"ok": true}, nil

		case "quitApp":
			quitClean()
			return nil, nil

		default:
			return nil, fmt.Errorf("unknown desktop rpc method: %s", method)
		}
	}

	_ = w.Bind("__ilaRpc", func(id string, method string, arg string) {
		go func() {
			res, err := handleRPC(method, arg)
			if appClosing.Load() {
				return
			}
			idJSON, _ := json.Marshal(id)
			if err != nil {
				if logs != nil {
					logs.Add("error", "system", "rpc "+method+": "+err.Error())
				}
				errJSON, _ := json.Marshal("Permintaan ke aplikasi desktop belum dapat diproses.")
				script := fmt.Sprintf("window.__ilaRpcResolve && window.__ilaRpcResolve(%s, null, %s);", string(idJSON), string(errJSON))
				dispatchUI(func() {
					if !appClosing.Load() {
						w.Eval(script)
					}
				})
				return
			}
			resJSON, mErr := json.Marshal(res)
			if mErr != nil {
				if logs != nil {
					logs.Add("error", "system", "rpc marshal "+method+": "+mErr.Error())
				}
				errJSON, _ := json.Marshal("Terjadi kendala saat memproses respons aplikasi desktop.")
				script := fmt.Sprintf("window.__ilaRpcResolve && window.__ilaRpcResolve(%s, null, %s);", string(idJSON), string(errJSON))
				dispatchUI(func() {
					if !appClosing.Load() {
						w.Eval(script)
					}
				})
				return
			}
			script := fmt.Sprintf("window.__ilaRpcResolve && window.__ilaRpcResolve(%s, %s, null);", string(idJSON), string(resJSON))
			dispatchUI(func() {
				if !appClosing.Load() {
					w.Eval(script)
				}
			})
		}()
	})

	// Ekspos window.ILADesktop (+ alias window.RekaviaDesktop) HANYA pada host server tepercaya;
	// hapus binding global pada halaman eksternal (mis. halaman login OAuth cTrader).
	initScript := fmt.Sprintf(`(function(){
		var host = (window.location && window.location.hostname || '').toLowerCase();
		var trusted = (host === %q || host === 'app.ilatrading.com' || host === 'api.ilatrading.com' || host === 'ilatrading.com' || host === 'rekavia.com' || host === 'localhost' || host === '127.0.0.1');
		var rpc = window.__ilaRpc;
		try { delete window.__ilaRpc; } catch(e){}
		if (!trusted || typeof rpc !== 'function') {
			return;
		}
		var seq = 0;
		var pending = Object.create(null);
		Object.defineProperty(window, '__ilaRpcResolve', {
			configurable: false,
			writable: false,
			enumerable: false,
			value: function(id, result, errMsg) {
				var cb = pending[id];
				if (!cb) return;
				delete pending[id];
				if (errMsg) {
					cb.reject(new Error(String(errMsg)));
				} else {
					cb.resolve(result);
				}
			}
		});
		function call(method, arg) {
			return new Promise(function(resolve, reject) {
				var id = 'r' + (++seq);
				pending[id] = { resolve: resolve, reject: reject };
				try {
					var p = rpc(id, method, arg == null ? '' : String(arg));
					if (p && typeof p.catch === 'function') {
						p.catch(function(e) {
							if (pending[id]) {
								delete pending[id];
								reject(e);
							}
						});
					}
				} catch (e) {
					delete pending[id];
					reject(e);
				}
			});
		}
		function toJSON(obj) {
			return typeof obj === 'string' ? obj : JSON.stringify(obj);
		}
		var bridge = Object.freeze({
			isDesktopApp: function(){ return true; },
			getStatus: function(){ return call('getStatus'); },
			setPaused: function(p){ return call('setPaused', p ? 'true' : 'false'); },
			upsertAccount: function(obj){ return call('upsertAccount', toJSON(obj)); },
			deleteAccount: function(id){ return call('deleteAccount', String(id || '')); },
			getSettings: function(){ return call('getSettings'); },
			setAutoStartup: function(v){ return call('setAutoStartup', v ? 'true' : 'false'); },
			setStartMinimized: function(v){ return call('setStartMinimized', v ? 'true' : 'false'); },
			createShortcuts: function(){ return call('createShortcuts'); },
			openExternal: function(u){ return call('openExternal', String(u || '')); },
			quitApp: function(){ return call('quitApp'); },
			getUpdateState: function(){ return call('getUpdateState'); },
			checkForUpdates: function(){ return call('checkForUpdates'); },
			restartToUpdate: function(){ return call('restartToUpdate'); },
			discoverMT5: function(){ return call('discoverMT5'); },
			discoverMT4: function(){ return call('discoverMT4'); },
			browseMT5Folder: function(){ return call('browseMT5Folder'); },
			browseMT4Folder: function(){ return call('browseMT4Folder'); },
			installMT5: function(obj){ return call('installMT5', toJSON(obj)); },
			installMT4: function(obj){ return call('installMT4', toJSON(obj)); },
			getMT5AutoLaunch: function(){ return call('getMT5AutoLaunch'); },
			setMT5AutoLaunch: function(accountId, enabled){ return call('setMT5AutoLaunch', toJSON({ account_id: String(accountId || ''), enabled: Boolean(enabled) })); },
			getNotificationPrefs: function(){ return call('getNotificationPrefs'); },
			setNotificationPrefs: function(obj){ return call('setNotificationPrefs', toJSON(obj)); },
			sendTestNotification: function(){ return call('sendTestNotification'); }
		});
		Object.defineProperty(window, 'ILADesktop', { configurable: false, writable: false, value: bridge });
		Object.defineProperty(window, 'RekaviaDesktop', { configurable: false, writable: false, value: bridge });
	})();`, allowedHost)

	w.Init(initScript)

	baseURL := strings.TrimRight(snap.ServerURL, "/")
	targetURL := baseURL + "/app/"
	if parsed, err := url.Parse(baseURL); err == nil && strings.HasPrefix(strings.ToLower(parsed.Hostname()), "app.") {
		targetURL = baseURL + "/"
	}
	w.Navigate(targetURL)

	if startMinimizedFlag || snap.StartMinimized {
		tray.hideMainWindow()
	}

	w.Run()
}
