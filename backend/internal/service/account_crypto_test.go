package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

func TestAccountService_CryptoConfig(t *testing.T) {
	svc := NewAccountService(AccountServiceDeps{
		RunnerEgressIP: "13.237.200.218",
	})
	cfg := svc.CryptoConfig(context.Background())
	if cfg.EgressIP != "13.237.200.218" {
		t.Fatalf("EgressIP = %q, ingin 13.237.200.218", cfg.EgressIP)
	}
	if cfg.DefaultLeverage != model.DefaultCryptoLeverage || cfg.MinLeverage != model.MinCryptoLeverage || cfg.MaxLeverage != model.MaxCryptoLeverage {
		t.Fatalf("leverage config tidak sesuai: %+v", cfg)
	}
	foundBinance := false
	for _, ex := range cfg.Exchanges {
		if ex.BrokerType == model.BrokerTypeBinanceFutures && ex.Enabled {
			foundBinance = true
		}
	}
	if !foundBinance {
		t.Fatalf("binance_futures harus enabled di CryptoConfig: %+v", cfg.Exchanges)
	}
}

func TestAccountService_CreateAndUpdateBinanceFutures(t *testing.T) {
	newSvc := func(auditor CryptoKeyAuditor) (AccountService, *fakeAccountRepo, *fakeCredRepo) {
		user := newTestUser("plus")
		users := newFakeUserRepo()
		users.users[user.Email] = user
		accounts := &fakeAccountRepo{accounts: map[string]*model.BrokerAccount{}}
		creds := &fakeCredRepo{creds: map[string]*model.Credential{}}
		svc := NewAccountService(AccountServiceDeps{
			Users:             users,
			Accounts:          accounts,
			Credentials:       creds,
			Subscriptions:     &fakeSubRepo{},
			Audit:             &fakeAuditRepo{},
			Sealer:            testKeyring(t),
			Strategies:        &fakeStrategies{ila3: "off"},
			FingerprintSecret: fingerprintTestSecret,
			RunnerEgressIP:    "13.237.200.218",
			CryptoAuditor:     auditor,
		})
		return svc, accounts, creds
	}

	const (
		validKey    = "BINANCE_API_KEY_1234567890ABCDEF"
		validSecret = "BINANCE_API_SECRET_1234567890ABCDEF"
	)

	t.Run("tolak API Key jika auditor menemukan izin Withdraw/Transfer/non-IP", func(t *testing.T) {
		svc, accounts, creds := newSvc(func(_ context.Context, _, _, _, _ string) error {
			return fmt.Errorf("%w: Demi keamanan dana Anda, matikan izin Withdrawals pada API Key Binance", apperror.ErrBadRequest)
		})
		_, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
			BrokerType:      model.BrokerTypeBinanceFutures,
			APIKey:          validKey,
			APISecret:       validSecret,
			DefaultLeverage: 5,
			MarginMode:      model.MarginModeIsolated,
		})
		if err == nil || !errors.Is(err, apperror.ErrBadRequest) || !strings.Contains(err.Error(), "Withdrawals") {
			t.Fatalf("err = %v, ingin ErrBadRequest Withdrawals", err)
		}
		if len(accounts.accounts) != 0 || len(creds.creds) != 0 {
			t.Fatalf("akun/kredensial tidak boleh tersimpan saat audit gagal")
		}
	})

	t.Run("tolak mode fixed lot pada akun crypto", func(t *testing.T) {
		svc, _, _ := newSvc(func(context.Context, string, string, string, string) error { return nil })
		_, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
			BrokerType: model.BrokerTypeBinanceFutures,
			APIKey:     validKey,
			APISecret:  validSecret,
			RiskMode:   model.RiskModeLot,
			LotSize:    0.01,
		})
		if !errors.Is(err, apperror.ErrBadRequest) {
			t.Fatalf("err = %v, ingin ErrBadRequest untuk RiskMode=lot", err)
		}
	})

	t.Run("create sukses, tolak API Key duplikat, dan update leverage/margin mode", func(t *testing.T) {
		auditCalls := 0
		svc, _, creds := newSvc(func(_ context.Context, brokerType, key, secret, _ string) error {
			auditCalls++
			if brokerType != model.BrokerTypeBinanceFutures || key != validKey || secret != validSecret {
				return errors.New("argumen auditor tidak sesuai")
			}
			return nil
		})

		created, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
			BrokerType:      model.BrokerTypeBinanceFutures,
			APIKey:          validKey,
			APISecret:       validSecret,
			DefaultLeverage: 10,
			MarginMode:      model.MarginModeIsolated,
			ExecutionVia:    model.ExecutionViaConnector, // harus dipaksa kembali ke cloud
		})
		if err != nil {
			t.Fatalf("create binance_futures: %v", err)
		}
		if auditCalls != 1 {
			t.Fatalf("auditCalls = %d, ingin 1", auditCalls)
		}
		if created.ExecutionVia != model.ExecutionViaCloud {
			t.Fatalf("ExecutionVia = %q, ingin cloud", created.ExecutionVia)
		}
		if created.DefaultLeverage != 10 || created.MarginMode != model.MarginModeIsolated {
			t.Fatalf("pengaturan crypto tidak sesuai: lev=%d mm=%q", created.DefaultLeverage, created.MarginMode)
		}
		if creds.creds[created.ID] == nil || creds.creds[created.ID].TokenFingerprint == "" {
			t.Fatalf("kredensial atau TokenFingerprint tidak tersimpan")
		}

		// API Key yang sama tidak boleh didaftarkan pada akun kedua.
		_, dupErr := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
			BrokerType: model.BrokerTypeBinanceFutures,
			APIKey:     validKey,
			APISecret:  validSecret,
		})
		if !errors.Is(dupErr, ErrDuplicateCredential) {
			t.Fatalf("duplikat API Key = %v, ingin ErrDuplicateCredential", dupErr)
		}

		// Update leverage & margin mode tanpa mengirim ulang API Key.
		newLev := 3
		newMM := model.MarginModeCross
		updated, err := svc.Update(context.Background(), userIDTest, created.ID, dto.UpdateAccountRequest{
			DefaultLeverage: &newLev,
			MarginMode:      &newMM,
		})
		if err != nil {
			t.Fatalf("update crypto: %v", err)
		}
		if updated.DefaultLeverage != 3 || updated.MarginMode != model.MarginModeCross {
			t.Fatalf("hasil update = lev=%d mm=%q, ingin 3 cross", updated.DefaultLeverage, updated.MarginMode)
		}

		// Update ke RiskMode=lot harus ditolak.
		lotMode := model.RiskModeLot
		if _, err := svc.Update(context.Background(), userIDTest, created.ID, dto.UpdateAccountRequest{
			RiskMode: &lotMode,
		}); !errors.Is(err, apperror.ErrBadRequest) {
			t.Fatalf("update RiskMode=lot = %v, ingin ErrBadRequest", err)
		}
	})
}
