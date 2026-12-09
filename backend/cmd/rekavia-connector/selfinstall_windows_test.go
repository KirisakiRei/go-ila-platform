//go:build windows

package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestSameWindowsPath(t *testing.T) {
	if !sameWindowsPath(`C:\Users\Test\AppData\Local\Programs\ILA Platform\RekaviaConnector.exe`, `c:/users/test/appdata/local/programs/ila platform/rekaviaconnector.exe`) {
		t.Fatalf("expected case-insensitive normalized paths to match")
	}
	if sameWindowsPath(`C:\Users\Test\Downloads\RekaviaConnector (5).exe`, `C:\Users\Test\AppData\Local\Programs\ILA Platform\RekaviaConnector.exe`) {
		t.Fatalf("expected different paths not to match")
	}
}

func TestIsDevOrTempBinary(t *testing.T) {
	if !isDevOrTempBinary(`C:\Users\LENOVO\AppData\Local\Temp\go-build123456\b001\exe\rekavia-connector.exe`) {
		t.Fatalf("expected go-build temp binary to be treated as dev binary")
	}
	if isDevOrTempBinary(`C:\Users\LENOVO\Downloads\RekaviaConnector (5).exe`) {
		t.Fatalf("expected Downloads binary to trigger self-install")
	}
}

func TestCopyAndReplaceExeOverwritesExisting(t *testing.T) {
	tmp := t.TempDir()
	src := filepath.Join(tmp, "RekaviaConnector (5).exe")
	dst := filepath.Join(tmp, "RekaviaConnector.exe")

	if err := os.WriteFile(dst, []byte("old-binary-v1.4.1"), 0o755); err != nil {
		t.Fatal(err)
	}
	newPayload := []byte("new-binary-v1.4.4-payload")
	if err := os.WriteFile(src, newPayload, 0o755); err != nil {
		t.Fatal(err)
	}

	if err := copyAndReplaceExe(src, dst); err != nil {
		t.Fatalf("copyAndReplaceExe failed: %v", err)
	}
	got, err := os.ReadFile(dst)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, newPayload) {
		t.Fatalf("destination binary was not overwritten: got %q", string(got))
	}
}
