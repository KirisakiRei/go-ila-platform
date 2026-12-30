package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"runtime/debug"
	"syscall"
	"time"

	"ila/backend/internal/desktopconnector/engine"
	"ila/backend/internal/desktopconnector/store"
)

func appendStartupLog(dataDir, level, message string) {
	if dataDir == "" {
		return
	}
	f, err := os.OpenFile(filepath.Join(dataDir, "app.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = fmt.Fprintf(f, "%s [%s] [startup] %s\n", time.Now().Format(time.RFC3339), level, message)
}

func main() {
	var dataDir string
	defer func() {
		if r := recover(); r != nil {
			appendStartupLog(dataDir, "FATAL", fmt.Sprintf("panic: %v\n%s", r, string(debug.Stack())))
			showErrorDialog(
				"ILA Platform",
				"ILA Platform mengalami kendala tak terduga dan perlu ditutup. Silakan buka kembali aplikasi ini.",
			)
			os.Exit(1)
		}
	}()

	minimized := flag.Bool("minimized", false, "mulai langsung tersembunyi di System Tray")
	serverFlag := flag.String("server", "", "timpa alamat server ILA Platform (default https://app.ilatrading.com)")
	uninstallFlag := flag.Bool("uninstall", false, "hapus ILA Platform Desktop dari perangkat ini")
	quietFlag := flag.Bool("quiet", false, "mode sunyi untuk uninstall")
	portableFlag := flag.Bool("portable", false, "jalankan tanpa menyalin ke folder instalasi tetap")
	flag.Parse()

	if *uninstallFlag {
		if err := runUninstall(*quietFlag); err != nil {
			if !*quietFlag {
				showErrorDialog("ILA Platform", "Penghapusan aplikasi belum berhasil diselesaikan. Tutup seluruh jendela ILA Platform terlebih dahulu lalu coba lagi.")
			}
			os.Exit(1)
		}
		os.Exit(0)
	}

	if !*portableFlag && ensureInstalledAndRelaunch(os.Args[1:]) {
		os.Exit(0)
	}

	releaseLock, err := acquireSingleInstance()
	if err != nil {
		// Jika aplikasi sudah berjalan di System Tray, tampilkan kembali jendelanya.
		notifyExistingInstance()
		os.Exit(0)
	}
	defer releaseLock()

	dataDir, err = store.DefaultDir()
	if err != nil {
		showErrorDialog(
			"ILA Platform",
			"Gagal menyiapkan folder data aplikasi di perangkat ini. Pastikan izin akses folder pengguna tidak diblokir lalu buka kembali aplikasi.",
		)
		os.Exit(1)
	}

	vault, err := store.Open(filepath.Join(dataDir, "vault.enc"))
	if err != nil {
		appendStartupLog(dataDir, "ERROR", "gagal membuka vault.enc: "+err.Error())
		showErrorDialog(
			"ILA Platform",
			"Gagal membuka penyimpanan kredensial lokal. Pastikan tidak ada proses lain yang mengunci file data aplikasi atau coba mulai ulang perangkat.",
		)
		os.Exit(1)
	}
	if *serverFlag != "" {
		_ = vault.SetServerURL(*serverFlag)
	}

	logs := engine.NewRingLog(filepath.Join(dataDir, "app.log"))
	mgr := engine.NewManager(vault, engine.DefaultBrokerFactory, logs)
	mgr.SetClientVersion(desktopAppVersion)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	mgr.Start(ctx)

	go func() {
		sigCh := make(chan os.Signal, 1)
		signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
		<-sigCh
		cancel()
	}()

	runDesktopApp(ctx, cancel, dataDir, vault, mgr, logs, *minimized)
	mgr.Stop()
}
