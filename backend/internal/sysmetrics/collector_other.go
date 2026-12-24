//go:build !linux

package sysmetrics

import "context"

func collectPlatform(_ context.Context, _ *Sample, _ string) {
	// Pembacaan /proc dan statfs hanya aktif di host Linux produksi (VPS 1 & VPS 2).
}
