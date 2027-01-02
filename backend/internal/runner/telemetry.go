package runner

import (
	"context"
	"sync"
	"time"

	"ila/backend/internal/model"
)

// TelemetryInterval adalah jeda pembaruan saldo akun broker (plans/05 §9).
// Satu kali per menit cukup untuk dashboard dan tetap ringan di VPS 1 GB.
const TelemetryInterval = 60 * time.Second

// telemetryAccountTimeout membatasi waktu sinkronisasi satu akun broker agar
// satu koneksi yang macet tidak pernah menghentikan sinkronisasi akun lain.
const telemetryAccountTimeout = 20 * time.Second

// RefreshTelemetry membaca saldo setiap akun aktif lalu menyimpannya.
//
// Tiap jenis broker (matchtrader, ctrader, binance_futures, bybit_futures, dll.)
// dijalankan paralel pada goroutine terpisah dengan batas waktu per akun sehingga
// gangguan pada satu broker tidak pernah menghambat broker lain.
func (s *Service) RefreshTelemetry(ctx context.Context) {
	accounts, err := s.store.ListActiveBrokerAccounts(ctx)
	if err != nil {
		s.logger.Error("gagal membaca akun aktif", "error", err.Error())
		return
	}

	byBroker := make(map[string][]model.BrokerAccount)
	for _, acc := range accounts {
		byBroker[acc.BrokerType] = append(byBroker[acc.BrokerType], acc)
	}

	var wg sync.WaitGroup
	for _, group := range byBroker {
		group := group
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range group {
				if ctx.Err() != nil {
					return
				}
				accCtx, cancel := context.WithTimeout(ctx, telemetryAccountTimeout)
				s.refreshAccount(accCtx, &group[i])
				cancel()
			}
		}()
	}
	wg.Wait()
}

// refreshAccount memperbarui satu akun, termasuk saat akun tidak terjangkau.
func (s *Service) refreshAccount(ctx context.Context, account *model.BrokerAccount) {
	// Akun MT5 dan akun yang berjalan lewat Local Connector tidak boleh dipolling
	// dari IP VPS cloud: telemetry & saldo dikirim langsung oleh konektor lokal
	// via /api/v1/connector/heartbeat.
	if model.IsMetaTraderBrokerType(account.BrokerType) || s.resolveExecutionRoute(ctx, account) != routeCloud {
		return
	}

	now := s.opts.Clock()

	state := &model.BrokerAccountState{
		BrokerAccountID: account.ID,
		UserID:          account.UserID,
		Connected:       false,
		LastSyncedAt:    &now,
		UpdatedAt:       now,
	}

	// Semua akun punya klien, termasuk simulasi (paper), sehingga saldo
	// dry-run tetap terlihat di dashboard.
	client, err := s.client(ctx, account)
	if err != nil {
		state.LastError = truncate(errText(err), model.RejectReasonMaxLen)
		s.persistState(ctx, state)
		return
	}

	snapshot, err := client.Account(ctx)
	if err != nil {
		state.LastError = truncate(errText(err), model.RejectReasonMaxLen)
		s.persistState(ctx, state)
		return
	}

	state.Connected = true
	state.Currency = snapshot.Currency
	state.Balance = snapshot.Balance
	state.Equity = snapshot.Equity
	state.FreeMargin = snapshot.FreeMargin
	s.persistState(ctx, state)

	// Broker menjawab: catat kapan terakhir koneksi benar-benar terbukti.
	// Tanpa ini dashboard tidak bisa membedakan "kredensial tersimpan" dari
	// "kredensial masih berlaku", dan kolom verifikasi selalu kosong.
	if err := s.store.MarkAccountVerified(ctx, account.ID, now); err != nil {
		s.logger.Warn("gagal mencatat verifikasi akun",
			"account_id", account.ID, "error", err.Error())
	}
}

func (s *Service) persistState(ctx context.Context, state *model.BrokerAccountState) {
	// Jangan pakai ctx yang mungkin sudah DeadlineExceeded dari panggilan broker
	// supaya error timeout tetap tercatat di broker_account_state.
	saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if err := s.store.UpsertAccountState(saveCtx, state); err != nil {
		s.logger.Error("gagal menyimpan telemetry akun",
			"account_id", state.BrokerAccountID, "error", err.Error())
	}
	s.pub.PublishTelemetry(saveCtx, state.BrokerAccountID)
}
