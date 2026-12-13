package main

import (
	"context"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/telegram"
)

// statusTerminal menandai status yang membuat setup tidak bisa dieksekusi lagi.
//
// Hanya status di sini yang memicu pelepasan tombol: status menengah (radar,
// mencari CISD) masih bisa berubah menjadi entry.
func statusTerminal(status string) bool {
	switch status {
	case model.SignalStatusConsumed, model.SignalStatusCancelled,
		model.SignalStatusExpired, model.SignalStatusSuperseded,
		model.SignalStatusRejected, model.SignalStatusSkipped:
		return true
	}
	return false
}

// lepasTombol mengubah tombol aksi pada pesan kartu sinyal menjadi tombol status
// nonaktif (mis. ⌛ Kedaluwarsa / ✅ Tereksekusi) melalui EditMessageReplyMarkup
// agar gambar chart dan level Entry/SL/TP tetap utuh di chat Telegram.
func (p *runnerPublisher) lepasTombol(ctx context.Context, userID, signalID, status, reason string) {
	if p.jejak == nil || p.tg == nil {
		return
	}
	rows, err := p.jejak.BelumDibersihkan(ctx, signalID)
	if err != nil {
		p.logger.Warn("gagal membaca jejak pesan bertombol", "signal_id", signalID, "error", err.Error())
		return
	}
	tombol := tombolStatusTerminal(status)
	for _, row := range rows {
		if row.UserID != userID {
			continue
		}
		if err := p.tg.EditMessageReplyMarkup(ctx, row.ChatID, row.MessageID, tombol); err != nil {
			p.logger.Info("tombol pesan sinyal tidak bisa diperbarui",
				"signal_id", signalID, "message_id", row.MessageID, "error", err.Error())
		}
		if err := p.jejak.TandaiDibersihkan(ctx, row.ID, time.Now().UTC()); err != nil {
			p.logger.Warn("gagal menandai pesan dibersihkan", "signal_id", signalID, "error", err.Error())
		}
	}
}

func tombolStatusTerminal(status string) [][]telegram.InlineButton {
	switch status {
	case model.SignalStatusExpired:
		return telegram.TombolStatusSinyal("⌛ Kedaluwarsa", telegram.CallbackNoopExpired)
	case model.SignalStatusConsumed:
		return telegram.TombolStatusSinyal("✅ Tereksekusi", telegram.CallbackNoop)
	case model.SignalStatusSkipped:
		return telegram.TombolStatusSinyal("⏭️ Dilewati", telegram.CallbackNoop)
	case model.SignalStatusRejected:
		return telegram.TombolStatusSinyal("❌ Tidak Dieksekusi", telegram.CallbackNoop)
	default:
		return telegram.TombolStatusSinyal("❌ Setup Berakhir", telegram.CallbackNoop)
	}
}

// alasanTidakBerlaku menerjemahkan status akhir menjadi kalimat singkat.
func alasanTidakBerlaku(status, reason string) string {
	switch status {
	case model.SignalStatusConsumed:
		return "Setup sudah dieksekusi."
	case model.SignalStatusSkipped:
		return "Setup dilewati."
	case model.SignalStatusRejected:
		if reason != "" {
			return reason
		}
		return "Setup tidak lolos pemeriksaan."
	case model.SignalStatusExpired:
		return "Waktu setup sudah habis."
	case model.SignalStatusSuperseded:
		return "Sudah digantikan setup yang lebih baru."
	case model.SignalStatusCancelled:
		return "Struktur pasar berubah, setup dibatalkan."
	}
	return ""
}
