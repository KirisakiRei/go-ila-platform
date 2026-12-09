//go:build !windows

package main

func ensureInstalledAndRelaunch(_ []string) bool { return false }
func runUninstall(_ bool) error                  { return nil }
