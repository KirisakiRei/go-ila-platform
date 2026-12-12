//go:build windows

package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestIsValidWebView2Version(t *testing.T) {
	cases := []struct {
		in   string
		want bool
	}{
		{"", false},
		{"   ", false},
		{"0.0.0.0", false},
		{"131.0.2903.86", true},
	}
	for _, tc := range cases {
		if got := isValidWebView2Version(tc.in); got != tc.want {
			t.Fatalf("isValidWebView2Version(%q) = %v, want %v", tc.in, got, tc.want)
		}
	}
}

func TestInspectPEArchRejectsNonPEFile(t *testing.T) {
	htmlPath := filepath.Join(t.TempDir(), "captive.exe")
	if err := os.WriteFile(htmlPath, []byte("<html>not an exe</html>"), 0o644); err != nil {
		t.Fatalf("write temp file: %v", err)
	}
	is64, valid := inspectPEArch(htmlPath)
	if valid || is64 {
		t.Fatalf("expected non-PE file to be rejected, got is64=%v valid=%v", is64, valid)
	}
}

func TestInspectPEArchAcceptsCurrentTestBinary(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatalf("os.Executable: %v", err)
	}
	is64, valid := inspectPEArch(exe)
	if !valid || !is64 {
		t.Fatalf("expected current 64-bit Windows test binary to be valid 64-bit PE, got is64=%v valid=%v", is64, valid)
	}
}
