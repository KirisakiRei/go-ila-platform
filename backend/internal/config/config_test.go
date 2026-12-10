package config

import "testing"

func TestLegacyMasterKeysMenguraiBeberapaVersi(t *testing.T) {
	cfg := &Config{MasterKeysLegacy: "1:a2V5LWxhbWEtc2F0dQ==,2:a2V5LWxhbWEtZHVh"}

	got := cfg.LegacyMasterKeys()

	if len(got) != 2 {
		t.Fatalf("ingin 2 kunci, dapat %d", len(got))
	}
	if got[1] != "a2V5LWxhbWEtc2F0dQ==" {
		t.Fatalf("kunci versi 1 salah: %q", got[1])
	}
	if got[2] != "a2V5LWxhbWEtZHVh" {
		t.Fatalf("kunci versi 2 salah: %q", got[2])
	}
}

func TestLegacyMasterKeysKosong(t *testing.T) {
	if got := (&Config{}).LegacyMasterKeys(); got != nil {
		t.Fatalf("ingin nil, dapat %v", got)
	}
}

func TestLegacyMasterKeysMelewatiEntriRusak(t *testing.T) {
	cfg := &Config{MasterKeysLegacy: "rusak,abc:bukan-angka,3:a2V5LW9r"}

	got := cfg.LegacyMasterKeys()

	if len(got) != 1 {
		t.Fatalf("ingin 1 kunci sah, dapat %d (%v)", len(got), got)
	}
	if got[3] != "a2V5LW9r" {
		t.Fatalf("kunci versi 3 salah: %q", got[3])
	}
}

func TestIsAIConfiguredByProvider(t *testing.T) {
	if (&Config{AIEnabled: true, AIProvider: "openai", AIAPIKey: "sk-1", AIModel: "m1"}).IsAIConfigured() {
		t.Fatalf("openai tanpa AI_BASE_URL harus tidak terkonfigurasi")
	}
	if !(&Config{AIEnabled: true, AIProvider: "openai", AIBaseURL: "http://9router", AIAPIKey: "sk-1", AIModel: "m1"}).IsAIConfigured() {
		t.Fatalf("openai lengkap harus terkonfigurasi")
	}
	if !(&Config{AIEnabled: true, AIProvider: "commandcode", AIAPIKey: "user_1", AIModel: "claude-sonnet-4"}).IsAIConfigured() {
		t.Fatalf("commandcode tanpa AI_BASE_URL harus terkonfigurasi (pakai endpoint default)")
	}
	if !(&Config{AIEnabled: true, AIProvider: "cmc", AIAPIKey: "user_1", AIModel: "claude-sonnet-4"}).IsAIConfigured() {
		t.Fatalf("alias cmc harus terkonfigurasi")
	}
	if (&Config{AIEnabled: true, AIProvider: "unknown", AIBaseURL: "http://x", AIAPIKey: "k", AIModel: "m"}).IsAIConfigured() {
		t.Fatalf("provider tidak dikenal harus false")
	}
}
