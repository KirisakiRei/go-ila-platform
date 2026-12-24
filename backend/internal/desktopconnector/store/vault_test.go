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

	if err := reopened.UpsertMT5AutoLaunch(MT5AutoLaunchEntry{
		AccountID:  "mt5-acc-1",
		InstallDir: `C:\Program Files\MetaTrader 5`,
		DataDir:    `C:\Users\Test\AppData\Roaming\MetaQuotes\Terminal\ABC`,
		Enabled:    true,
	}); err != nil {
		t.Fatalf("UpsertMT5AutoLaunch: %v", err)
	}
	reopened2, err := Open(path)
	if err != nil {
		t.Fatalf("Reopen2 vault: %v", err)
	}
	mt5List := reopened2.Snapshot().MT5AutoLaunch
	if len(mt5List) != 1 || mt5List[0].AccountID != "mt5-acc-1" || !mt5List[0].Enabled {
		t.Fatalf("unexpected MT5AutoLaunch after reopen: %+v", mt5List)
	}
	updated, found, err := reopened2.SetMT5AutoLaunchEnabled("mt5-acc-1", false)
	if err != nil || !found || updated.Enabled {
		t.Fatalf("SetMT5AutoLaunchEnabled failed: entry=%+v found=%v err=%v", updated, found, err)
	}
}

func TestVaultMigratesLegacyRekaviaServerURL(t *testing.T) {
	path := filepath.Join(t.TempDir(), "vault.enc")
	v, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	if err := v.SetServerURL("https://rekavia.com"); err != nil {
		t.Fatalf("SetServerURL: %v", err)
	}
	reopened, err := Open(path)
	if err != nil {
		t.Fatalf("Reopen: %v", err)
	}
	if got := reopened.Snapshot().ServerURL; got != "https://app.ilatrading.com" {
		t.Fatalf("ServerURL = %q, want https://app.ilatrading.com", got)
	}
}
