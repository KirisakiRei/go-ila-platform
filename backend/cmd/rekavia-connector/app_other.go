//go:build !windows

package main

import (
	"context"
	"fmt"
	"os"

	"ila/backend/internal/desktopconnector/engine"
	"ila/backend/internal/desktopconnector/store"
)

func notifyExistingInstance() {}

func showErrorDialog(title, body string) {
	fmt.Fprintf(os.Stderr, "[%s] %s\n", title, body)
}

func runDesktopApp(ctx context.Context, _ context.CancelFunc, _ string, vault *store.Vault, _ *engine.Manager, _ *engine.RingLog, _ bool) {
	fmt.Printf("ILA Platform Connector (headless mode) berjalan ke %s\n", vault.Snapshot().ServerURL)
	<-ctx.Done()
}
