package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"ila/backend/internal/desktopconnector/engine"
	"ila/backend/internal/desktopconnector/store"
)

func main() {
	minimized := flag.Bool("minimized", false, "mulai langsung tersembunyi di System Tray")
	serverFlag := flag.String("server", "", "timpa alamat server Rekavia (default https://rekavia.com)")
	uninstallFlag := flag.Bool("uninstall", false, "hapus ILA Platform Desktop dari perangkat ini")
	quietFlag := flag.Bool("quiet", false, "mode sunyi untuk uninstall")
	portableFlag := flag.Bool("portable", false, "jalankan tanpa menyalin ke folder instalasi tetap")
	flag.Parse()

	if *uninstallFlag {
		if err := runUninstall(*quietFlag); err != nil {
			fmt.Fprintf(os.Stderr, "gagal uninstall: %v\n", err)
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

	dataDir, err := store.DefaultDir()
	if err != nil {
		fmt.Fprintf(os.Stderr, "gagal menyiapkan folder data lokal: %v\n", err)
		os.Exit(1)
	}

	vault, err := store.Open(filepath.Join(dataDir, "vault.enc"))
	if err != nil {
		fmt.Fprintf(os.Stderr, "gagal membuka brankas kredensial: %v\n", err)
		os.Exit(1)
	}
	if *serverFlag != "" {
		_ = vault.SetServerURL(*serverFlag)
	}

	logs := engine.NewRingLog(filepath.Join(dataDir, "app.log"))
	mgr := engine.NewManager(vault, engine.DefaultBrokerFactory, logs)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	mgr.Start(ctx)

	go func() {
		sigCh := make(chan os.Signal, 1)
		signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
		<-sigCh
		cancel()
	}()

	runDesktopApp(ctx, cancel, dataDir, vault, mgr, *minimized)
	mgr.Stop()
}
