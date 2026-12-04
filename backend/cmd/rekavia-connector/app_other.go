//go:build !windows

package main

import (
	"context"
	"fmt"

	"ila/backend/internal/desktopconnector/engine"
	"ila/backend/internal/desktopconnector/store"
)

func notifyExistingInstance() {}

func runDesktopApp(ctx context.Context, _ context.CancelFunc, _ string, vault *store.Vault, _ *engine.Manager, _ bool) {
	fmt.Printf("ILA Platform Connector (headless mode) berjalan ke %s\n", vault.Snapshot().ServerURL)
	<-ctx.Done()
}
