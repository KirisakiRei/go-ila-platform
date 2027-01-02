//go:build windows

package service

// Fallback Windows untuk pengembangan/unit test lokal; di Linux produksi
// memakai syscall.Statfs pada admin_backup_disk_unix.go.
func diskFreeBytes(dir string) (uint64, error) {
	return 10 * 1024 * 1024 * 1024, nil
}
