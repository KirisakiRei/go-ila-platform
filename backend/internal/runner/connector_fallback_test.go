package runner_test

import (
	"context"
	"encoding/base64"
	"fmt"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/runner"
	ingest "ila/backend/internal/runner/ingest"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/cryptox"
)

type credFakeStore struct {
	*fakeStore
	creds map[string]*model.Credential
}

func (c *credFakeStore) FindCredential(_ context.Context, accountID string) (*model.Credential, error) {
	if cred, ok := c.creds[accountID]; ok {
		return cred, nil
	}
	return nil, apperror.ErrNotFound
}

func setupConnectorFallbackRepo(t *testing.T) repository.ConnectorRepository {
	t.Helper()
	dsn := fmt.Sprintf("file:%s_%d?mode=memory&cache=shared", t.Name(), time.Now().UnixNano())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&model.BrokerAccount{}, &model.ConnectorSession{}, &model.ConnectorCommand{}, &model.ConnectorEventLog{}); err != nil {
		t.Fatalf("automigrate: %v", err)
	}
	return repository.NewConnectorRepository(db)
}

func TestExpiredConnectorCommandFallbackToCloud(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 4, 14, 0, 0, 0, time.UTC)

	tests := []struct {
		name         string
		executionVia string
		wantOpenPos  bool
		wantReject   runner.RejectReason
	}{
		{
			name:         "cadangan server aktif mengeksekusi via cloud",
			executionVia: model.ExecutionViaConnectorFallbackCloud,
			wantOpenPos:  true,
		},
		{
			name:         "mode ketat menolak sinyal tanpa menyentuh cloud",
			executionVia: model.ExecutionViaConnector,
			wantOpenPos:  false,
			wantReject:   runner.RejectConnectorOffline,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			baseStore := newFakeStore()
			kr, err := cryptox.NewKeyring(1, base64.StdEncoding.EncodeToString([]byte("0123456789abcdef0123456789abcdef")), nil)
			if err != nil {
				t.Fatalf("keyring: %v", err)
			}
			rawCred, err := runner.EncodeCredentials(broker.Credentials{Platform: "paper", AccountID: "acct-u1", Token: "paper-token"})
			if err != nil {
				t.Fatalf("encode cred: %v", err)
			}
			env, err := kr.Seal(rawCred, []byte("acct-u1"))
			if err != nil {
				t.Fatalf("seal cred: %v", err)
			}
			store := &credFakeStore{
				fakeStore: baseStore,
				creds: map[string]*model.Credential{
					"acct-u1": {
						BrokerAccountID: "acct-u1",
						UserKeyWrapped:  env.UserKeyWrapped,
						UserKeyNonce:    env.UserKeyNonce,
						Ciphertext:      env.Ciphertext,
						Nonce:           env.Nonce,
						KeyVersion:      env.KeyVersion,
					},
				},
			}
			pub := &fakePublisher{}
			connRepo := setupConnectorFallbackRepo(t)

			addUser(baseStore, "u1", "plus", "auto", false)
			baseStore.accounts["acct-u1"].BrokerType = "paper"
			baseStore.accounts["acct-u1"].ExecutionVia = tc.executionVia

			// Konektor awalnya online (heartbeat segar).
			if err := connRepo.UpsertSession(ctx, &model.ConnectorSession{
				BrokerAccountID: "acct-u1",
				UserID:          "u1",
				DeviceID:        "pc-1",
				ClientType:      model.ConnectorTypeDesktop,
				LastHeartbeatAt: now,
			}); err != nil {
				t.Fatalf("upsert session: %v", err)
			}

			sigPB := readySignal("XAUUSD", time.Hour)
			sig, ok := ingest.ConvertSignal(sigPB)
			if !ok {
				t.Fatal("konversi sinyal gagal")
			}
			sig.ExpiresAt = now.Add(time.Hour)
			baseStore.signals[sig.SignalID] = sig

			registry := broker.NewRegistry()
			registry.Register("paper", func(accountID, brokerType string) (broker.Client, error) {
				return broker.NewPaperClient(accountID, brokerType), nil
			})

			curTime := now
			svc := runner.NewService(store, registry, pub, discardLogger(), runner.Options{
				Policy:          runner.DefaultDailyPolicy(),
				SlippageGuard:   false,
				AutoExecute:     true,
				MarketOpenCheck: false,
				Settings:        ila3General(),
				ConnectorRepo:   connRepo,
				Clock:           func() time.Time { return curTime },
			}).WithKeyring(kr)

			// Sinyal masuk saat konektor masih dianggap online -> masuk antrean konektor.
			svc.ProcessSignalForAccount(ctx, "acct-u1", sig)
			if len(store.positions) != 0 {
				t.Fatalf("posisi tidak boleh langsung terbuka via cloud saat konektor masih online")
			}

			// Perangkat mati mendadak -> TTL 45 detik habis tanpa ACK.
			curTime = now.Add(50 * time.Second)
			svc.MonitorPositions(ctx)

			if tc.wantOpenPos {
				if len(store.positions) != 1 {
					t.Fatalf("cadangan server seharusnya membuka 1 posisi, dapat %d", len(store.positions))
				}
			} else {
				if len(store.positions) != 0 {
					t.Fatalf("mode ketat tidak boleh membuka posisi cloud, dapat %d", len(store.positions))
				}
				us, err := store.FindUserSignal(ctx, "u1", sig.SignalID)
				if err != nil || us.RejectReason != string(tc.wantReject) {
					t.Fatalf("alasan penolakan = %+v (err=%v), ingin %q", us, err, tc.wantReject)
				}
			}
		})
	}
}
