package main

import (
	"context"
	"log/slog"
	"time"

	"ila/backend/internal/repository"
)

// rentangSimpanJejak adalah masa simpan catatan pesan bertombol.
//
// Telegram menolak mengedit pesan yang lebih tua dari 48 jam, jadi catatan
// tiga hari sudah pasti tidak terpakai lagi.
const rentangSimpanJejak = 72 * time.Hour

// jedaBersihJejak membatasi pembersihan ke sekali sehari.
const jedaBersihJejak = 24 * time.Hour

// jedaAwalPruneHistoris menunda pruning tabel besar setelah proses baru hidup
// agar startup runner dan sinkronisasi awal engine tidak berebut I/O database.
const jedaAwalPruneHistoris = 2 * time.Minute

// pruneLoop membuang jejak pesan Telegram lama dan data historis kedaluwarsa secara berkala.
func pruneLoop(
	ctx context.Context,
	jejak repository.TelegramMessageRepository,
	historis repository.PruneRepository,
	logger *slog.Logger,
) {
	if jejak == nil && historis == nil {
		return
	}

	bersihkanTelegram := func() {
		if jejak == nil {
			return
		}
		batas := time.Now().UTC().Add(-rentangSimpanJejak)
		jumlah, err := jejak.HapusLama(ctx, batas)
		if err != nil {
			logger.Warn("gagal membersihkan jejak pesan telegram", "error", err.Error())
			return
		}
		if jumlah > 0 {
			logger.Info("jejak pesan telegram dibersihkan", "jumlah", jumlah)
		}
	}

	bersihkanHistoris := func() {
		if historis == nil {
			return
		}
		report, err := historis.PruneHistorical(ctx, time.Now().UTC(), repository.DefaultPruneConfig())
		if err != nil {
			logger.Warn("gagal membersihkan data historis lama", "error", err.Error())
			return
		}
		if report.Total() > 0 {
			logger.Info("data historis lama dibersihkan",
				"approval_tokens", report.ApprovalTokens,
				"signal_events", report.SignalEvents,
				"notifications", report.Notifications,
				"user_signals", report.UserSignals,
				"candle_snapshots", report.CandleSnapshots,
			)
		}
	}

	bersihkanTelegram()

	if historis != nil {
		startupTimer := time.NewTimer(jedaAwalPruneHistoris)
		select {
		case <-ctx.Done():
			startupTimer.Stop()
			return
		case <-startupTimer.C:
			bersihkanHistoris()
		}
	}

	ticker := time.NewTicker(jedaBersihJejak)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			bersihkanTelegram()
			bersihkanHistoris()
		}
	}
}
