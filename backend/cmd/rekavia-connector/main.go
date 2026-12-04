package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"ila/backend/internal/desktopconnector/engine"
	"ila/backend/internal/desktopconnector/store"
	"ila/backend/internal/desktopconnector/ui"
)

func main() {
	headless := flag.Bool("headless", false, "jalankan tanpa membuka jendela browser otomatis")
	serverFlag := flag.String("server", "", "timpa alamat server Rekavia (default https://rekavia.com)")
	flag.Parse()

	releaseLock, err := acquireSingleInstance()
	if err != nil {
		fmt.Fprintln(os.Stderr, err.Error())
		os.Exit(1)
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

	uiSrv, err := ui.NewServer(vault, mgr, func() {
		cancel()
	})
	if err != nil {
		fmt.Fprintf(os.Stderr, "gagal memulai dashboard lokal: %v\n", err)
		mgr.Stop()
		os.Exit(1)
	}

	fmt.Printf("Rekavia Desktop Connector berjalan.\nDashboard lokal: %s\n", uiSrv.URL())
	if !*headless {
		openBrowser(uiSrv.URL())
	}

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)

	select {
	case <-sigCh:
		cancel()
	case <-ctx.Done():
	}

	shutCtx, shutCancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer shutCancel()
	_ = uiSrv.Close(shutCtx)
	mgr.Stop()
}
