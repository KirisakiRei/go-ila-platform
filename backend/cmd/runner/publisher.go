package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/discord"
	"ila/backend/internal/dto"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/runner"
	"ila/backend/internal/runner/notify"
	"ila/backend/internal/runner/pushnotify"
	"ila/backend/internal/service"
	"ila/backend/internal/settings"
	"ila/backend/internal/telegram"
	"ila/backend/internal/timezone"
)

// runnerPublisher menerjemahkan perubahan status Runner menjadi notifikasi.
//
// Dipisah dari inti Runner agar aturan trading bisa diuji tanpa kanal
// pesan, dan agar kegagalan kanal tidak pernah mengubah keputusan trading.
type cachedSignalChart struct {
	data []byte
	at   time.Time
}

type runnerPublisher struct {
	store    repository.RunnerRepository
	notifier *notify.Notifier
	push     *pushnotify.Notifier
	baseURL  string
	logger   *slog.Logger
	// flags memberi angka kuota harian yang berlaku saat ini. Tanpa ini
	// notifikasi memakai nilai bawaan yang bisa berbeda dari pengaturan admin.
	flags runner.Flags
	// jejak menyimpan pesan bot yang masih bertombol, agar tombol lama bisa
	// diubah statusnya (mis. Kedaluwarsa) saat setup berakhir.
	jejak   repository.TelegramMessageRepository
	tg      *telegram.Client
	candles func(ctx context.Context, symbol, feed, timeframe string, limit int) ([]market.Candle, error)

	chartMu    sync.Mutex
	chartCache map[string]cachedSignalChart
}

// signalChartPNG merender gambar chart HTF+LTF sekali per sinyal lalu men-cache
// singkat agar fan-out ke banyak user tetap hemat CPU & RAM.
func (p *runnerPublisher) signalChartPNG(ctx context.Context, sig *model.Signal) []byte {
	if p == nil || p.candles == nil || sig == nil || strings.TrimSpace(sig.SignalID) == "" {
		return nil
	}
	now := time.Now()
	p.chartMu.Lock()
	if entry, ok := p.chartCache[sig.SignalID]; ok && now.Sub(entry.at) < 2*time.Minute {
		p.chartMu.Unlock()
		return entry.data
	}
	p.chartMu.Unlock()

	fetchCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()

	var (
		htfCandles []market.Candle
		ltfCandles []market.Candle
		wg         sync.WaitGroup
	)
	if htf := strings.TrimSpace(sig.Htf); htf != "" {
		wg.Add(1)
		go func() {
			defer wg.Done()
			htfCandles, _ = p.candles(fetchCtx, sig.Symbol, sig.FeedSource, htf, 60)
		}()
	}
	if ltf := strings.TrimSpace(sig.Ltf); ltf != "" {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ltfCandles, _ = p.candles(fetchCtx, sig.Symbol, sig.FeedSource, ltf, 80)
		}()
	}
	wg.Wait()

	var pngBytes []byte
	if len(htfCandles) >= 2 || len(ltfCandles) >= 2 {
		if rendered, err := discord.RenderSignalChartPNG(discord.ChartSnapshotInput{
			Signal:     sig,
			HTFCandles: htfCandles,
			LTFCandles: ltfCandles,
		}); err == nil {
			pngBytes = rendered
		} else if p.logger != nil {
			p.logger.Warn("gagal render gambar chart telegram, fallback ke teks",
				"signal_id", sig.SignalID, "error", err.Error())
		}
	}

	p.chartMu.Lock()
	if p.chartCache == nil {
		p.chartCache = make(map[string]cachedSignalChart)
	}
	if len(p.chartCache) >= 32 {
		for k, v := range p.chartCache {
			if now.Sub(v.at) >= 2*time.Minute {
				delete(p.chartCache, k)
			}
		}
		if len(p.chartCache) >= 32 {
			clear(p.chartCache)
		}
	}
	p.chartCache[sig.SignalID] = cachedSignalChart{data: pngBytes, at: now}
	p.chartMu.Unlock()
	return pngBytes
}

// PublishSignal mengirim notifikasi untuk satu perubahan status sinyal user.
func (p *runnerPublisher) PublishSignal(ctx context.Context, userID, signalID, status, reason string) {
	if statusTerminal(status) {
		p.lepasTombol(ctx, userID, signalID, status, reason)
	}
	signal, err := p.store.FindSignal(ctx, signalID)
	if err != nil {
		p.logger.Warn("notifikasi dilewati: sinyal tidak ditemukan", "signal_id", signalID)
		return
	}
	if !isEntryAlertStatus(status, reason) && p.sudahPunyaPosisiSejenis(ctx, userID, signal) {
		// Posisi pada pair dan arah yang sama sudah terbuka: kemajuan radar (WAIT_*)
		// untuk slot itu hanya mengulang setup yang sudah dijalankan. Notifikasi
		// sinyal entry tetap diteruskan agar user tetap tahu setup entry baru muncul.
		return
	}

	// Notifikasi Telegram difokuskan ke kartu Entry & status eksekusi saja
	// (mirip alert Discord) agar chat user tidak penuh tahap radar menengah.
	// Status CANCELLED/EXPIRED/SUPERSEDED tidak mengirim pesan baru karena
	// lepasTombol di atas sudah mengubah tombol kartu entry menjadi Kedaluwarsa.
	switch status {
	case model.SignalStatusReadyToEntry,
		model.SignalStatusOpportunity,
		model.SignalStatusRejected,
		model.SignalStatusConsumed:
	default:
		return
	}

	// Penanda kejadian memakai SLOT agar histori satu setup tetap konsisten,
	// namun tetap dipisah antara ILA 2.0 dan ILA 3.0 yang berjalan paralel.
	messageKey := slotMessageKey(signal, userID, p.kejadianSlot(ctx, userID, signal))

	if p.notifier != nil && !(status == model.SignalStatusRejected && !runner.RejectTerkirimKeTelegram(runner.RejectReason(reason))) {
		p.notifier.EnqueueSignal(userID, messageKey, signalID, func(chatID string) telegram.Message {
			_ = chatID

			switch status {
			case model.SignalStatusReadyToEntry:
				token, link := p.approveLink(ctx, userID, signalID)
				return telegram.FormatSetupDetailedMessage(telegram.SetupMessageParams{
					Symbol:          signal.Symbol,
					Direction:       signal.Direction,
					StrategyVersion: signal.StrategyVersion,
					Htf:             signal.Htf,
					Ltf:             signal.Ltf,
					EntryPrice:      signal.EntryPrice,
					StopLoss:        signal.StopLoss,
					TakeProfit:      signal.TakeProfit,
					RiskReward:      signal.RiskReward,
					RiskPercent:     defaultRiskPercent,
					ApprovalLink:    link,
					ApproveToken:    token,
					ExpiresAt:       signal.ExpiresAt,
					Photo:           p.signalChartPNG(ctx, signal),
					PhotoName:       "chart.png",
				})

			case model.SignalStatusOpportunity:
				token, link := p.approveLink(ctx, userID, signalID)
				return telegram.FormatSetupDetailedMessage(telegram.SetupMessageParams{
					Symbol:          signal.Symbol,
					Direction:       signal.Direction,
					StrategyVersion: signal.StrategyVersion,
					Htf:             signal.Htf,
					Ltf:             signal.Ltf,
					EntryPrice:      signal.EntryPrice,
					StopLoss:        signal.StopLoss,
					TakeProfit:      signal.TakeProfit,
					RiskReward:      signal.RiskReward,
					ApprovalLink:    link,
					ApproveToken:    token,
					HeldNote:        "Auto-entry ditahan pengaturan akun. Klik Eksekusi bila tetap ingin masuk manual.",
					ExpiresAt:       signal.ExpiresAt,
					Photo:           p.signalChartPNG(ctx, signal),
					PhotoName:       "chart.png",
				})

			case model.SignalStatusConsumed:
				posisiLink := telegram.AppURL(p.baseURL, "/posisi")
				pos, _ := p.store.FindOpenPositionBySignal(ctx, userID, signalID)
				if pos != nil {
					return telegram.FormatPositionOpenedMessage(telegram.PositionOpenedParams{
						Symbol:       pos.Symbol,
						Direction:    pos.Direction,
						Htf:          signal.Htf,
						Ltf:          signal.Ltf,
						TicketNumber: pos.TicketNumber,
						BrokerType:   p.namaBroker(ctx, pos.BrokerAccountID, pos.UserID),
						LotSize:      pos.LotSize,
						OpenPrice:    pos.OpenPrice,
						StopLoss:     pos.StopLoss,
						TakeProfit:   pos.TakeProfit,
						OutcomeR:     pos.OutcomeR,
						OpenedAt:     pos.OpenedAt,
						PosisiLink:   posisiLink,
					})
				}
				return telegram.FormatPositionOpenedMessage(telegram.PositionOpenedParams{
					Symbol:       signal.Symbol,
					Direction:    signal.Direction,
					Htf:          signal.Htf,
					Ltf:          signal.Ltf,
					TicketNumber: "",
					BrokerType:   "",
					LotSize:      0,
					OpenPrice:    signal.EntryPrice,
					StopLoss:     signal.StopLoss,
					TakeProfit:   signal.TakeProfit,
					OutcomeR:     signal.RiskReward,
					OpenedAt:     time.Now(),
					PosisiLink:   posisiLink,
				})

			case model.SignalStatusRejected:
				alasan := runner.RejectReason(reason)
				// Penahanan karena tier atau metode hanya tampil di dashboard.
				if !runner.RejectTerkirimKeTelegram(alasan) {
					return telegram.Message{}
				}
				// Pagar otomatis (posisi terbuka / batas harian akun / 2-strike):
				// tetap kirim kartu Entry + chart dengan tombol Eksekusi langsung
				// agar user bebas memutuskan sendiri.
				if runner.OverrideKuotaManual(alasan) {
					token, link := p.approveLink(ctx, userID, signalID)
					return telegram.FormatSetupDetailedMessage(telegram.SetupMessageParams{
						Symbol:          signal.Symbol,
						Direction:       signal.Direction,
						StrategyVersion: signal.StrategyVersion,
						Htf:             signal.Htf,
						Ltf:             signal.Ltf,
						EntryPrice:      signal.EntryPrice,
						StopLoss:        signal.StopLoss,
						TakeProfit:      signal.TakeProfit,
						RiskReward:      signal.RiskReward,
						ApprovalLink:    link,
						ApproveToken:    token,
						HeldNote:        p.catatanPenahananManual(ctx, userID, alasan),
						ExpiresAt:       signal.ExpiresAt,
						Photo:           p.signalChartPNG(ctx, signal),
						PhotoName:       "chart.png",
					})
				}
				if alasan == runner.RejectDailyWin {
					return telegram.FormatSetupDetailedMessage(telegram.SetupMessageParams{
						Symbol:          signal.Symbol,
						Direction:       signal.Direction,
						StrategyVersion: signal.StrategyVersion,
						Htf:             signal.Htf,
						Ltf:             signal.Ltf,
						EntryPrice:      signal.EntryPrice,
						StopLoss:        signal.StopLoss,
						TakeProfit:      signal.TakeProfit,
						RiskReward:      signal.RiskReward,
						HeldNote:        "Auto-entry dihentikan: target profit harian sudah tercapai.",
						LockedLabel:     "🔒 Target Harian Tercapai",
						ExpiresAt:       signal.ExpiresAt,
						Photo:           p.signalChartPNG(ctx, signal),
						PhotoName:       "chart.png",
					})
				}
				return telegram.FormatHeldMessage(telegram.HeldParams{
					Symbol:          signal.Symbol,
					Direction:       signal.Direction,
					StrategyVersion: signal.StrategyVersion,
					Htf:             signal.Htf,
					Ltf:             signal.Ltf,
					EntryPrice:      signal.EntryPrice,
					StopLoss:        signal.StopLoss,
					TakeProfit:      signal.TakeProfit,
					RiskReward:      signal.RiskReward,
					Alasan:          alasanPenahanan(alasan),
					Keterangan:      alasan.Teks(),
					KuotaTerpakai:   p.kuotaAngka(ctx, userID, alasan, false),
					KuotaMaks:       p.kuotaAngka(ctx, userID, alasan, true),
					BatasTunggu:     batasTunggu(signal.ExpiresAt),
					Link:            p.tautanTindakan(ctx, userID, signalID, signal.Symbol),
				})
			}
			return telegram.Message{}
		})
	}

	// Web Push dikirim untuk sinyal siap entry (READY_TO_ENTRY / OPPORTUNITY),
	// serta tetap ditampilkan saat eksekusi otomatis tertahan karena user sedang
	// ada posisi aktif atau kuota trade harian sudah terpenuhi.
	if p.push != nil &&
		shouldSendEntryWebPush(status, reason) &&
		reason != string(runner.RejectEntitlement) {
		p.enqueueReadyWebPush(userID, signal, messageKey, status)
	}
}

// isEntryAlertStatus menandai status entry yang tidak boleh dibisukan meskipun
// user sudah memiliki posisi terbuka pada pair & arah yang sama.
func slotMessageKey(signal *model.Signal, userID string, kejadian int) string {
	if signal != nil && signal.StrategyVersion == "ila-3.0" {
		return fmt.Sprintf("slot:ila-3.0:%s:%s:%s:%s:%s:%d",
			signal.Symbol, signal.Htf, signal.Ltf, signal.Direction, userID, kejadian)
	}
	return fmt.Sprintf("slot:%s:%s:%s:%s:%s:%d",
		signal.Symbol, signal.Htf, signal.Ltf, signal.Direction, userID, kejadian)
}

func isEntryAlertStatus(status, reason string) bool {
	switch status {
	case model.SignalStatusReadyToEntry, model.SignalStatusOpportunity, model.SignalStatusConsumed:
		return true
	case model.SignalStatusRejected:
		return isQuotaOrOpenPositionReject(reason)
	default:
		return false
	}
}

// isQuotaOrOpenPositionReject menandai alasan penahanan eksekusi akibat posisi
// aktif atau kuota trade harian terpenuhi — notifikasi entry tetap harus tampil.
func isQuotaOrOpenPositionReject(reason string) bool {
	switch runner.RejectReason(reason) {
	case runner.RejectOpenPosition, runner.RejectDailyQuota, runner.RejectDailyWin, runner.RejectTwoStrike:
		return true
	default:
		return false
	}
}

func shouldSendEntryWebPush(status, reason string) bool {
	if status == model.SignalStatusReadyToEntry || status == model.SignalStatusOpportunity {
		return true
	}
	return status == model.SignalStatusRejected && isQuotaOrOpenPositionReject(reason)
}

func (p *runnerPublisher) catatanPenahananManual(ctx context.Context, userID string, alasan runner.RejectReason) string {
	switch alasan {
	case runner.RejectOpenPosition:
		return "Auto-entry ditahan: masih ada posisi terbuka di akun. Klik Eksekusi bila tetap ingin masuk manual."
	case runner.RejectDailyQuota:
		terpakai := p.kuotaAngka(ctx, userID, alasan, false)
		maks := p.kuotaAngka(ctx, userID, alasan, true)
		if maks > 0 {
			return fmt.Sprintf("Auto-entry ditahan: batas trade harian akun tercapai (%d/%d). Klik Eksekusi bila tetap ingin masuk manual.", terpakai, maks)
		}
		return "Auto-entry ditahan: batas trade harian akun tercapai. Klik Eksekusi bila tetap ingin masuk manual."
	case runner.RejectTwoStrike:
		return "Auto-entry ditahan: batas 2x SL beruntun aktif. Klik Eksekusi bila tetap ingin masuk manual."
	default:
		return "Auto-entry ditahan. Klik Eksekusi bila tetap ingin masuk manual."
	}
}

// radarHTFParams menyusun parameter radar tahap 1 dan 2 dari baris sinyal.
func (p *runnerPublisher) radarHTFParams(ctx context.Context, signal *model.Signal) telegram.RadarHTFParams {
	_ = ctx
	var htfSweep dto.SignalHtfSweep
	if signal.HtfSweepJSON != "" {
		_ = json.Unmarshal([]byte(signal.HtfSweepJSON), &htfSweep)
	}

	batas := htfSweep.StopLoss
	if batas == 0 {
		batas = signal.StopLoss
	}
	detail := htfSweep.Details
	if detail == "" {
		// Summary engine memuat istilah internal, jadi disaring lebih dulu.
		detail = telegram.Sanitize(signal.Summary)
	}

	return telegram.RadarHTFParams{
		Symbol:          signal.Symbol,
		Direction:       signal.Direction,
		StrategyVersion: signal.StrategyVersion,
		Htf:             signal.Htf,
		Ltf:             signal.Ltf,
		TargetDOL:       htfSweep.TargetDOL,
		StopLoss:        batas,
		Details:         detail,
		Siklus:          siklusCandle(signal.Htf, signal.PublishedAt),
		DashboardLink:   telegram.AppURL(p.baseURL, "/sinyal?pair="+signal.Symbol),
	}
}

// siklusCandle menyebut candle yang sedang berjalan dan jam New York-nya.
//
// Zona memakai America/New_York, bukan offset tetap: November masih EDT (UTC-4)
// sementara Desember EST (UTC-5), dan offset tetap membuat jam meleset satu jam
// selama separuh tahun.
func siklusCandle(htf string, terbit time.Time) string {
	if htf == "" || terbit.IsZero() {
		return ""
	}
	ny := terbit.In(timezone.NY)
	return fmt.Sprintf("Candle %s · %s NY", htf, ny.Format("15:04"))
}

// alasanPenahanan menerjemahkan grup alasan Runner ke kelompok tampilan.
func alasanPenahanan(reason runner.RejectReason) telegram.AlasanPenahanan {
	switch runner.RejectGroupOf(reason) {
	case runner.GroupKuota:
		return telegram.PenahananKuota
	case runner.GroupPosisi:
		return telegram.PenahananPosisi
	case runner.GroupAkun:
		return telegram.PenahananAkun
	case runner.GroupPasar:
		return telegram.PenahananPasar
	case runner.GroupSistem:
		return telegram.PenahananSistem
	case runner.GroupHarga:
		return telegram.PenahananHarga
	default:
		return telegram.PenahananBatal
	}
}

// batasTunggu menampilkan batas waktu dalam WIB; kosong bila tidak ada.
func batasTunggu(expiresAt time.Time) string {
	if expiresAt.IsZero() {
		return ""
	}
	wib := expiresAt.In(time.FixedZone("WIB", 7*3600))
	return wib.Format("02 Jan 15:04") + " WIB"
}

// tautanTindakan memilih tombol: approve bila masih boleh dieksekusi manual,
// dashboard bila tidak.
func (p *runnerPublisher) tautanTindakan(ctx context.Context, userID, signalID, symbol string) string {
	if _, link := p.approveLink(ctx, userID, signalID); link != "" {
		return link
	}
	return telegram.AppURL(p.baseURL, "/sinyal?pair="+symbol)
}

// namaBroker membaca label broker akun untuk notifikasi posisi.
// Gagal membaca bukan alasan menahan notifikasi; baris broker hanya dilewati.
func (p *runnerPublisher) namaBroker(ctx context.Context, accountID, userID string) string {
	if accountID == "" || userID == "" {
		return ""
	}
	akun, err := p.store.FindBrokerAccount(ctx, accountID, userID)
	if err != nil || akun == nil {
		return ""
	}
	return akun.BrokerType
}

// kuotaAngka mengisi baris kuota harian untuk penahanan karena aturan harian.
//
// Angka hanya diambil saat memang relevan: membaca ringkasan harian untuk
// alasan lain hanya menambah query tanpa mengubah isi pesan.
func (p *runnerPublisher) kuotaAngka(ctx context.Context, userID string, alasan runner.RejectReason, mauMaks bool) int {
	if runner.RejectGroupOf(alasan) != runner.GroupKuota {
		return 0
	}

	if mauMaks {
		// Batas dibaca dari pengaturan aktif, bukan nilai bawaan, agar pesan
		// menyebut angka yang benar-benar dipakai Runner saat menahan setup.
		maks := runner.DefaultDailyPolicy().MaxTrades
		if p.flags != nil {
			maks = p.flags.Int(ctx, settings.KeyMaxDailyTrades, maks)
		}
		return runner.DailyPolicy{MaxTrades: maks}.Clamp().MaxTrades
	}

	summary, err := p.store.FindDailySummary(ctx, userID, runner.DayKey(time.Now()))
	if err != nil {
		p.logger.Warn("kuota harian tidak terbaca untuk notifikasi", "user_id", userID, "error", err.Error())
		return 0
	}
	return summary.TotalTrades
}

// PublishTelemetry hanya mencatat perubahan; backend-api membaca langsung
// dari tabel status akun untuk dashboard.
func (p *runnerPublisher) PublishTelemetry(_ context.Context, accountID string) {
	p.logger.Debug("telemetry akun diperbarui", "account_id", accountID)
}

// PublishPositionClosed memberi tahu user bahwa posisinya sudah ditutup,
// beserta hasil dan sisa kuota hari ini.
func (p *runnerPublisher) PublishPositionClosed(ctx context.Context, pos *model.Position, daily *runner.DailyOutcome) {
	if pos == nil {
		return
	}

	messageKey := "pos:closed:" + pos.ID

	dailyNote := p.dailyNote(daily)

	if p.notifier != nil {
		p.notifier.Enqueue(pos.UserID, messageKey, func(chatID string) telegram.Message {
			_ = chatID
			posisiLink := telegram.AppURL(p.baseURL, "/posisi")
			// Timeframe diambil dari sinyal asal agar user tahu setup mana yang
			// menghasilkan posisi ini. Gagal membaca bukan alasan menahan kabar.
			htf, ltf := p.timeframePosisi(ctx, pos)
			return telegram.FormatClosedMessage(telegram.ClosedParams{
				Symbol:      pos.Symbol,
				Direction:   pos.Direction,
				Htf:         htf,
				Ltf:         ltf,
				Result:      positionResultLabel(pos.Status),
				EntryPrice:  pos.OpenPrice,
				ExitPrice:   pos.ExitPrice,
				ProfitLoss:  pos.ProfitLoss,
				OutcomeR:    pos.OutcomeR,
				Duration:    durasiPosisi(pos.OpenedAt, pos.ClosedAt),
				DailyNote:   dailyNote,
				RiwayatLink: posisiLink,
			})
		})
	}

	// Web Push penutupan posisi dikirim untuk TP, SL, dan tutup manual.
	if p.push != nil &&
		(pos.Status == model.PositionStatusClosedTP ||
			pos.Status == model.PositionStatusClosedSL ||
			pos.Status == model.PositionStatusClosedManual) {
		p.enqueueClosedWebPush(pos)
	}
}

// PublishPositionOpened mengirim notifikasi Web Push ketika posisi entry baru
// berhasil dibuka di broker (baik entry otomatis maupun konfirmasi manual).
func (p *runnerPublisher) PublishPositionOpened(_ context.Context, pos *model.Position, _ *model.Signal, isAuto bool) {
	if p.push == nil || pos == nil {
		return
	}

	posCopy := *pos
	p.push.Enqueue(pushnotify.Job{
		UserID:     posCopy.UserID,
		MessageKey: "wp:open:" + posCopy.ID,
		Kind:       pushnotify.KindEntry,
		TTLSeconds: 86400,
		Topic:      "pos-open-" + posCopy.Symbol,
		Build: func(_ context.Context) service.WebPushPayload {
			title := fmt.Sprintf("✅ %s · %s %.2f lot Tereksekusi", posCopy.Symbol, posCopy.Direction, posCopy.LotSize)
			if isAuto {
				title = fmt.Sprintf("⚡ %s · %s %.2f lot Dibuka (Otomatis)", posCopy.Symbol, posCopy.Direction, posCopy.LotSize)
			}
			body := fmt.Sprintf(
				"Open %s · SL %s · TP %s",
				formatPushPrice(posCopy.Symbol, posCopy.OpenPrice),
				formatPushPrice(posCopy.Symbol, posCopy.StopLoss),
				formatPushPrice(posCopy.Symbol, posCopy.TakeProfit),
			)
			return service.WebPushPayload{
				Title: title,
				Body:  body,
				URL:   "/app/posisi",
				Tag:   "ila-pos-open-" + posCopy.ID,
				Kind:  "entry",
			}
		},
	})
}

// PublishPositionBreakeven mengirim notifikasi Telegram dan Web Push ketika
// Auto Break Even memindahkan SL ke harga entry.
func (p *runnerPublisher) PublishPositionBreakeven(ctx context.Context, pos *model.Position, triggerR float64) {
	if pos == nil {
		return
	}

	posCopy := *pos
	htf, ltf := p.timeframePosisi(ctx, &posCopy)
	posisiLink := telegram.AppURL(p.baseURL, "/posisi")

	if p.notifier != nil {
		brokerName := p.namaBroker(ctx, posCopy.BrokerAccountID, posCopy.UserID)
		p.notifier.Enqueue(posCopy.UserID, "pos:be:"+posCopy.ID, func(_ string) telegram.Message {
			return telegram.FormatPositionBreakevenMessage(telegram.PositionBreakevenParams{
				Symbol:       posCopy.Symbol,
				Direction:    posCopy.Direction,
				Htf:          htf,
				Ltf:          ltf,
				TicketNumber: posCopy.TicketNumber,
				BrokerType:   brokerName,
				OpenPrice:    posCopy.OpenPrice,
				NewStopLoss:  posCopy.StopLoss,
				TriggerR:     triggerR,
				PosisiLink:   posisiLink,
			})
		})
	}

	if p.push != nil {
		p.push.Enqueue(pushnotify.Job{
			UserID:     posCopy.UserID,
			MessageKey: "wp:be:" + posCopy.ID,
			Kind:       pushnotify.KindExit,
			TTLSeconds: 86400,
			Topic:      "pos-be-" + posCopy.Symbol,
			Build: func(_ context.Context) service.WebPushPayload {
				return service.WebPushPayload{
					Title: fmt.Sprintf("🛡️ %s · Auto Break Even (+%.2fR)", posCopy.Symbol, triggerR),
					Body: fmt.Sprintf(
						"%s SL dipindah ke entry %s agar risiko terkunci impas.",
						posCopy.Direction,
						formatPushPrice(posCopy.Symbol, posCopy.StopLoss),
					),
					URL:  "/app/posisi",
					Tag:  "ila-pos-be-" + posCopy.ID,
					Kind: "exit",
				}
			},
		})
	}
}

// PublishPositionPartialClose mengirim notifikasi Telegram dan Web Push ketika
// Auto Partial Close berhasil merealisasikan sebagian (atau seluruh) volume.
func (p *runnerPublisher) PublishPositionPartialClose(
	ctx context.Context,
	pos *model.Position,
	closedLots float64,
	percent int,
	triggerR float64,
	fullClosed bool,
) {
	if pos == nil {
		return
	}

	posCopy := *pos
	htf, ltf := p.timeframePosisi(ctx, &posCopy)
	posisiLink := telegram.AppURL(p.baseURL, "/posisi")

	if p.notifier != nil {
		brokerName := p.namaBroker(ctx, posCopy.BrokerAccountID, posCopy.UserID)
		p.notifier.Enqueue(posCopy.UserID, "pos:partial:"+posCopy.ID, func(_ string) telegram.Message {
			return telegram.FormatPositionPartialCloseMessage(telegram.PositionPartialCloseParams{
				Symbol:        posCopy.Symbol,
				Direction:     posCopy.Direction,
				Htf:           htf,
				Ltf:           ltf,
				TicketNumber:  posCopy.TicketNumber,
				BrokerType:    brokerName,
				ClosedLots:    closedLots,
				RemainingLots: posCopy.LotSize,
				Percent:       percent,
				TriggerR:      triggerR,
				FullClosed:    fullClosed,
				PosisiLink:    posisiLink,
			})
		})
	}

	if p.push != nil {
		p.push.Enqueue(pushnotify.Job{
			UserID:     posCopy.UserID,
			MessageKey: "wp:partial:" + posCopy.ID,
			Kind:       pushnotify.KindExit,
			TTLSeconds: 86400,
			Topic:      "pos-partial-" + posCopy.Symbol,
			Build: func(_ context.Context) service.WebPushPayload {
				title := fmt.Sprintf("💰 %s · Partial Close %d%% (+%.2fR)", posCopy.Symbol, percent, triggerR)
				body := fmt.Sprintf(
					"%s %.2f lot ditutup (sisa %.2f lot tetap berjalan).",
					posCopy.Direction,
					closedLots,
					posCopy.LotSize,
				)
				if fullClosed {
					title = fmt.Sprintf("💰 %s · Partial Close 100%% (+%.2fR)", posCopy.Symbol, triggerR)
					body = fmt.Sprintf("%s %.2f lot ditutup penuh.", posCopy.Direction, closedLots)
				}
				return service.WebPushPayload{
					Title: title,
					Body:  body,
					URL:   "/app/posisi",
					Tag:   "ila-pos-partial-" + posCopy.ID,
					Kind:  "exit",
				}
			},
		})
	}
}

// PublishDailyTradeWarning mengirim peringatan risiko saat akun mencapai ambang
// peringatan harian (mis. trade ke-3 pada tier Ultimate).
func (p *runnerPublisher) PublishDailyTradeWarning(ctx context.Context, userID, accountID string, tradeCount, maxTrades int) {
	day := runner.DayKey(time.Now())
	label := p.namaBroker(ctx, accountID, userID)
	if p.notifier != nil {
		p.notifier.Enqueue(userID, "daily-warn:"+accountID+":"+day, func(_ string) telegram.Message {
			return telegram.FormatDailyTradeWarningMessage(label, tradeCount, maxTrades, telegram.AppURL(p.baseURL, "/posisi"))
		})
	}
	if p.push != nil {
		p.push.Enqueue(pushnotify.Job{
			UserID:     userID,
			MessageKey: "wp:daily-warn:" + accountID + ":" + day,
			Kind:       pushnotify.KindEntry,
			TTLSeconds: 43200,
			Topic:      "daily-warn-" + accountID,
			Build: func(_ context.Context) service.WebPushPayload {
				return service.WebPushPayload{
					Title: fmt.Sprintf("⚠️ Peringatan Risiko (%d/%d Trade)", tradeCount, maxTrades),
					Body:  fmt.Sprintf("%s telah mencapai %d dari %d trade hari ini. Jaga disiplin risiko.", label, tradeCount, maxTrades),
					URL:   "/app/posisi",
					Tag:   "ila-daily-warn-" + accountID + "-" + day,
					Kind:  "entry",
				}
			},
		})
	}
}

func (p *runnerPublisher) enqueueReadyWebPush(userID string, signal *model.Signal, slotKey, status string) {
	if signal == nil {
		return
	}
	sigCopy := *signal
	ttl := 300
	if !sigCopy.ExpiresAt.IsZero() {
		rem := int(time.Until(sigCopy.ExpiresAt).Seconds())
		if rem < 60 {
			ttl = 60
		} else if rem > 3600 {
			ttl = 3600
		} else {
			ttl = rem
		}
	}

	p.push.Enqueue(pushnotify.Job{
		UserID:     userID,
		MessageKey: "wp:ready:" + slotKey,
		Kind:       pushnotify.KindEntry,
		TTLSeconds: ttl,
		Topic:      "ready-" + sigCopy.Symbol,
		Build: func(bctx context.Context) service.WebPushPayload {
			targetURL := "/app/sinyal?pair=" + sigCopy.Symbol
			if status != model.SignalStatusRejected {
				rawToken, _ := p.approveLink(bctx, userID, sigCopy.SignalID)
				if rawToken != "" {
					targetURL = "/app/approve/" + rawToken
				}
			}

			title, body := formatReadyWebPush(sigCopy)

			return service.WebPushPayload{
				Title:              title,
				Body:               body,
				URL:                targetURL,
				Tag:                "ila-ready-" + sigCopy.SignalID,
				Kind:               "entry",
				RequireInteraction: true,
			}
		},
	})
}

func formatReadyWebPush(sig model.Signal) (string, string) {
	ikon := "🟢"
	if sig.Direction == "SELL" {
		ikon = "🔴"
	}

	cycle := pushCycleLabel(sig.StrategyVersion, sig.Htf, sig.Ltf)
	title := fmt.Sprintf("%s %s %s", ikon, sig.Direction, sig.Symbol)
	if cycle != "" {
		title += " · " + cycle
	}

	body := fmt.Sprintf("RR 1:%.2f · Siap Entry · Ketuk untuk detail", sig.RiskReward)
	return title, body
}

// pushCycleLabel memetakan pasangan HTF/LTF ke nama Time Cycle baku agar
// konsisten dengan label Signals & Radar di aplikasi.
func pushCycleLabel(strategy, htf, ltf string) string {
	h := strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(htf), " ", ""))
	l := strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(ltf), " ", ""))
	switch strategy {
	case "ila-2.0", "":
		switch {
		case (h == "Q" || h == "Q1") && (l == "W" || l == "W1" || l == "1W"):
			return "Yearly Cycle"
		case (h == "MN" || h == "MN1") && (l == "D" || l == "D1" || l == "1D"):
			return "Quarterly Cycle"
		case (h == "W" || h == "W1" || h == "1W") && (l == "4H" || l == "H4"):
			return "Monthly Cycle"
		case (h == "D" || h == "D1" || h == "1D") && (l == "1H" || l == "H1"):
			return "Weekly Cycle"
		case (h == "4H" || h == "H4") && (l == "15M" || l == "M15"):
			return "Daily Cycle"
		case (h == "1H" || h == "H1") && (l == "5M" || l == "M5"):
			return "90M Cycle"
		case (h == "15M" || h == "M15") && (l == "1M" || l == "M1"):
			return "Micro Cycle"
		}
	case "ila-3.0":
		switch {
		case (h == "Q" || h == "Q1") && (l == "W" || l == "W1" || l == "1W"):
			return "Yearly Cycle"
		case (h == "MN" || h == "MN1") && (l == "D" || l == "D1" || l == "1D"):
			return "Quarterly Cycle"
		case (h == "W" || h == "W1" || h == "1W") && (l == "4H" || l == "H4"):
			return "Monthly Cycle"
		case (h == "D" || h == "D1" || h == "1D") && (l == "1H" || l == "H1"):
			return "Weekly Cycle"
		case (h == "4H" || h == "H4") && (l == "15M" || l == "M15"):
			return "Daily Cycle"
		case (h == "1H" || h == "H1") && (l == "5M" || l == "M5"):
			return "90M Cycle"
		case (h == "15M" || h == "M15") && (l == "1M" || l == "M1"):
			return "Micro Cycle"
		}
	}
	if h != "" && l != "" {
		return h + "→" + l
	}
	return h
}

func (p *runnerPublisher) enqueueClosedWebPush(pos *model.Position) {
	posCopy := *pos
	p.push.Enqueue(pushnotify.Job{
		UserID:     posCopy.UserID,
		MessageKey: "wp:close:" + posCopy.ID,
		Kind:       pushnotify.KindExit,
		TTLSeconds: 86400,
		Topic:      "pos-close-" + posCopy.Symbol,
		Build: func(_ context.Context) service.WebPushPayload {
			var title string
			switch posCopy.Status {
			case model.PositionStatusClosedTP:
				title = fmt.Sprintf("🎯 %s · Target Tercapai (%+.2fR)", posCopy.Symbol, posCopy.OutcomeR)
			case model.PositionStatusClosedSL:
				title = fmt.Sprintf("🛑 %s · Stop Loss (%+.2fR)", posCopy.Symbol, posCopy.OutcomeR)
			default:
				title = fmt.Sprintf("⏹️ %s · Posisi Ditutup Manual", posCopy.Symbol)
			}

			var body string
			if posCopy.ProfitLoss != 0 || posCopy.OutcomeR != 0 {
				sign := ""
				if posCopy.ProfitLoss > 0 {
					sign = "+"
				}
				body = fmt.Sprintf(
					"Hasil %s$%.2f · Exit %s",
					sign,
					posCopy.ProfitLoss,
					formatPushPrice(posCopy.Symbol, posCopy.ExitPrice),
				)
			} else {
				body = fmt.Sprintf(
					"Exit %s · Ketuk untuk melihat jurnal eksekusi.",
					formatPushPrice(posCopy.Symbol, posCopy.ExitPrice),
				)
			}

			return service.WebPushPayload{
				Title: title,
				Body:  body,
				URL:   "/app/posisi",
				Tag:   "ila-pos-close-" + posCopy.ID,
				Kind:  "exit",
			}
		},
	})
}

func formatPushPrice(symbol string, price float64) string {
	if price <= 0 {
		return "—"
	}
	upper := strings.ToUpper(symbol)
	switch {
	case strings.Contains(upper, "XAU"), strings.Contains(upper, "XAG"),
		strings.Contains(upper, "JPY"), strings.Contains(upper, "US30"),
		strings.Contains(upper, "USTEC"), strings.Contains(upper, "NAS"),
		strings.Contains(upper, "SPX"), strings.Contains(upper, "BTC"),
		strings.Contains(upper, "ETH"):
		return fmt.Sprintf("%.2f", price)
	default:
		return fmt.Sprintf("%.5f", price)
	}
}

// kejadianSlot mengembalikan nomor peralihan status terakhir untuk satu slot
// (pair, pasangan timeframe, dan arah) milik satu user.
//
// Nomor ini yang membuat tahap yang sama bisa dikirim lagi setelah setup
// mundur: `WAIT_HTF_SWEEP` pertama dan `WAIT_HTF_SWEEP` setelah gagal di tahap
// 3 adalah dua kejadian berbeda, sehingga kuncinya berbeda dan kabar mundur
// tetap sampai.
//
// Kegagalan membaca dianggap 0: notifikasi lebih baik terkirim sekali lebih
// sering daripada hilang sama sekali.
func (p *runnerPublisher) kejadianSlot(ctx context.Context, userID string, signal *model.Signal) int {
	jumlah, err := p.store.HitungKejadianSlot(ctx, userID, signal.Symbol, signal.Htf, signal.Ltf, signal.Direction)
	if err != nil {
		p.logger.Warn("gagal menghitung peristiwa slot",
			"symbol", signal.Symbol, "htf", signal.Htf, "ltf", signal.Ltf,
			"error", err.Error())
		return 0
	}
	return jumlah
}

// kejadianSinyal mengembalikan nomor peralihan status terakhir untuk satu
// sinyal dan user. Nilainya stabil selama status tidak berpindah, sehingga
// kiriman berulang tetap memakai kunci yang sama dan tertahan oleh pengklaim
// pesan.
//
// Kegagalan membaca dianggap 0: notifikasi lebih baik terkirim sekali lebih
// sering daripada hilang sama sekali.
func (p *runnerPublisher) kejadianSinyal(ctx context.Context, userID, signalID string) int {
	jumlah, err := p.store.HitungKejadianSinyal(ctx, userID, signalID)
	if err != nil {
		p.logger.Warn("gagal menghitung peristiwa sinyal",
			"signal_id", signalID, "error", err.Error())
		return 0
	}
	return jumlah
}

// sudahPunyaPosisiSejenis melaporkan apakah user sudah memegang posisi terbuka
// pada pair, pasangan timeframe, dan arah yang sama dengan sinyal ini.
//
// Kemajuan radar untuk slot yang sama datang berkali-kali; setelah posisinya
// terbuka, kiriman berikutnya hanya mengulang setup yang sudah dijalankan.
func (p *runnerPublisher) sudahPunyaPosisiSejenis(ctx context.Context, userID string, signal *model.Signal) bool {
	posisi, err := p.store.ListOpenPositionsByUser(ctx, userID)
	if err != nil {
		// Gagal membaca posisi tidak boleh menelan notifikasi.
		return false
	}
	for i := range posisi {
		pos := &posisi[i]
		if pos.SourceSignalID == signal.SignalID {
			// Status untuk sinyal yang membuka posisi itu sendiri tetap harus
			// dikirim: itulah kabar eksekusinya.
			return false
		}
		if !strings.EqualFold(pos.Symbol, signal.Symbol) || pos.Direction != signal.Direction {
			continue
		}
		htf, ltf := p.timeframePosisi(ctx, pos)
		if htf == signal.Htf && ltf == signal.Ltf {
			return true
		}
	}
	return false
}

// timeframePosisi membaca pasangan timeframe dari sinyal yang membuka posisi.
// Kosong bila sinyal asalnya tidak ditemukan; kolomnya lalu dilewati saja.
func (p *runnerPublisher) timeframePosisi(ctx context.Context, pos *model.Position) (string, string) {
	if pos.SourceSignalID == "" {
		return "", ""
	}
	signal, err := p.store.FindSignal(ctx, pos.SourceSignalID)
	if err != nil || signal == nil {
		return "", ""
	}
	return signal.Htf, signal.Ltf
}

// durasiPosisi menghitung lama posisi terbuka dalam bahasa yang ringkas.
func durasiPosisi(buka time.Time, tutup *time.Time) string {
	if buka.IsZero() {
		return ""
	}
	akhir := time.Now()
	if tutup != nil && !tutup.IsZero() {
		akhir = *tutup
	}
	lama := akhir.Sub(buka)
	if lama < 0 {
		return ""
	}

	jam := int(lama.Hours())
	menit := int(lama.Minutes()) % 60
	switch {
	case jam >= 24:
		return fmt.Sprintf("%d hari %d jam", jam/24, jam%24)
	case jam > 0:
		return fmt.Sprintf("%d jam %d menit", jam, menit)
	default:
		return fmt.Sprintf("%d menit", menit)
	}
}

// positionResultLabel menerjemahkan status teknis menjadi bahasa user.
func positionResultLabel(status string) string {
	switch status {
	case model.PositionStatusClosedTP:
		return "Target tercapai"
	case model.PositionStatusClosedSL:
		return "Stop loss"
	case model.PositionStatusClosedManual:
		return "Ditutup manual"
	default:
		return "Selesai"
	}
}

// dailyNote menyusun catatan kuota agar user tahu apakah masih bisa trade.
func (p *runnerPublisher) dailyNote(daily *runner.DailyOutcome) string {
	if daily == nil {
		return ""
	}
	if daily.Locked {
		return "Trading dihentikan untuk hari ini. Lanjut besok."
	}
	remaining := daily.MaxTrades - daily.TotalTrades
	if remaining < 0 {
		remaining = 0
	}
	if remaining == 0 {
		return "Kuota trading hari ini sudah terpakai."
	}
	return fmt.Sprintf("Sisa kuota hari ini: %d trade.", remaining)
}

// approveLink membuat token sekali pakai lalu menyusun deep-link.
// Token disimpan sebagai hash; plaintext hanya dikirim ke user.
//
// Token mentah ikut dikembalikan karena tombol inline di Telegram mengirim
// callback berisi token, bukan tautan.
func (p *runnerPublisher) approveLink(ctx context.Context, userID, signalID string) (token string, link string) {
	raw, hash, err := newApprovalToken()
	if err != nil {
		p.logger.Error("gagal membuat token konfirmasi", "error", err.Error())
		return "", ""
	}
	record := &model.ApprovalToken{
		TokenHash: hash,
		UserID:    userID,
		SignalID:  signalID,
		Action:    "ENTRY",
		ExpiresAt: time.Now().UTC().Add(5 * time.Minute),
	}
	if err := p.store.CreateApprovalToken(ctx, record); err != nil {
		p.logger.Error("gagal menyimpan token konfirmasi", "error", err.Error())
		return "", ""
	}
	return raw, telegram.DeepLink(p.baseURL, raw)
}

// defaultRiskPercent adalah risiko acuan yang ditampilkan di pesan.
// Nilai final tetap dihitung Runner dari pengaturan akun.
const defaultRiskPercent = 0.5
