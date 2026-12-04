package store

import (
	"path/filepath"
	"testing"
)

func TestVaultRoundTripAndEncryption(t *testing.T) {
	path := filepath.Join(t.TempDir(), "vault.enc")
	v, err := Open(path)
	if err != nil {
		t.Fatalf("Open new vault: %v", err)
	}

	acc, err := v.UpsertAccount(AccountConfig{
		Label:            "FTMO MatchTrader",
		BrokerType:       "matchtrader",
		ConnectorToken:   "rkv_secret_token_123456",
		MatchTraderToken: "mt-bearer-token-abcdef123456",
		Enabled:          true,
	})
	if err != nil {
		t.Fatalf("UpsertAccount: %v", err)
	}

	reopened, err := Open(path)
	if err != nil {
		t.Fatalf("Reopen vault: %v", err)
	}
	snap := reopened.Snapshot()
	if len(snap.Accounts) != 1 {
		t.Fatalf("accounts=%d, want 1", len(snap.Accounts))
	}
	got := snap.Accounts[0]
	if got.ID != acc.ID || got.ConnectorToken != "rkv_secret_token_123456" || got.MatchTraderToken != "mt-bearer-token-abcdef123456" {
		t.Fatalf("vault mismatch: %+v", got)
	}

	if err := reopened.DeleteAccount(acc.ID); err != nil {
		t.Fatalf("DeleteAccount: %v", err)
	}
	if len(reopened.Snapshot().Accounts) != 0 {
		t.Fatal("account seharusnya sudah terhapus")
	}
}
