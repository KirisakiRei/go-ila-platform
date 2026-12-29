package discordnotify

import (
	"context"
	"log/slog"
	"math"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/discord"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

const (
	configCacheTTL    = 10 * time.Second
	crossFeedDedupWin = 30 * time.Minute
	queueCapacity     = 256
	chartFetchTimeout = 6 * time.Second
)

// CandleFetcher mengambil riwayat candle pasar untuk merender potongan chart HTF/LTF.
type CandleFetcher func(ctx context.Context, symbol, feed, timeframe string, limit int) ([]market.Candle, error)

// Store memisahkan ketergantungan database agar notifier mudah diuji.
type Store interface {
	LoadSetting(ctx context.Context, key string) (string, error)
	SaveSetting(ctx context.Context, key, value, reason, actorID string) error
	CountSentOnDate(ctx context.Context, dateWIB string) (int64, error)
	CountSentByCycleOnDate(ctx context.Context, dateWIB string) (map[string]int64, error)
	HasBroadcast(ctx context.Context, signalID string) (bool, error)
	HasRecentDuplicate(ctx context.Context, symbol, direction, strategy, htf, ltf string, since time.Time) (bool, error)
	RecordBroadcast(ctx context.Context, rec *model.DiscordBroadcast) error
	ListForRecapDate(ctx context.Context, dateWIB string) ([]repository.DiscordBroadcastView, error)
	ListPendingOutcomeAlerts(ctx context.Context, since time.Time, limit int) ([]repository.DiscordBroadcastView, error)
	MarkOutcomeNotified(ctx context.Context, id, outcomeStatus string, at time.Time) error
}

// Sender mengirim embed ke webhook Discord.
type Sender interface {
	SendEmbed(ctx context.Context, webhookURL string, embed discord.Embed) (string, error)
}

// extendedSender menyediakan fitur tambahan webhook (channel_id, edit embed, metadata guild).
type extendedSender interface {
	SendEmbedWithMeta(ctx context.Context, webhookURL string, embed discord.Embed) (discord.SendResult, error)
	EditEmbed(ctx context.Context, webhookURL, messageID string, embed discord.Embed) error
	FetchWebhookMeta(ctx context.Context, webhookURL string) (discord.WebhookMeta, error)
}

type attachmentSender interface {
	SendEmbedWithAttachment(ctx context.Context, webhookURL string, embed discord.Embed, att *discord.Attachment) (discord.SendResult, error)
}

type reactionSender interface {
	HasBotToken() bool
	AddRunningReactions(ctx context.Context, channelID, messageID string) error
	AddOutcomeReactions(ctx context.Context, channelID, messageID, outcomeStatus string) error
}

// periodicRecapStore adalah ekstensi opsional Store untuk rekap rentang tanggal
// (mingguan, bulanan, quarterly, tahunan) dan arsip discord_recap_log.
type periodicRecapStore interface {
	ListForRecapDateRange(ctx context.Context, startDateWIB, endDateWIB string) ([]repository.DiscordBroadcastView, error)
	HasRecapLog(ctx context.Context, periodType, periodKey string) (bool, error)
	RecordRecapLog(ctx context.Context, rec *model.DiscordRecapLog) error
}

// openRecapRefreshStore adalah ekstensi opsional periodicRecapStore untuk
// memperbarui pesan rekap yang sebelumnya masih memuat call berstatus Running.
type openRecapRefreshStore interface {
	periodicRecapStore
	ListOpenRecapLogs(ctx context.Context, since time.Time, limit int) ([]model.DiscordRecapLog, error)
	UpdateRecapLog(ctx context.Context, rec *model.DiscordRecapLog) error
}

// carryOverRecapStore adalah ekstensi opsional Store untuk mengambil sinyal
// periode sebelumnya yang baru tutup TP/SL pada rentang rekap berjalan.
type carryOverRecapStore interface {
	ListCarryOverClosedInRange(ctx context.Context, startDateWIB, endDateWIB string) ([]repository.DiscordBroadcastView, error)
}

const (
	outcomeAlertLookbackDays = 90
	openRecapRefreshInterval = 5 * time.Minute
)

// Notifier menyiarkan sinyal READY ke Discord secara asinkron dan mengirim
// alert hasil TP/SL serta rekap harian sesuai jadwal WIB tanpa mengganggu order broker.
type Notifier struct {
	store         Store
	sender        Sender
	sealer        discord.StringSealer
	logger        *slog.Logger
	clock         func() time.Time
	candleFetcher CandleFetcher

	mu               sync.RWMutex
	cachedCfg        discord.SignalConfig
	cachedExp        time.Time
	cachedMetaURL    string
	cachedMeta       discord.WebhookMeta
	lastRecapRefresh time.Time

	queue chan *model.Signal
	wg    sync.WaitGroup
}

// New membuat notifier Discord dengan satu worker latar belakang.
func New(store Store, sender Sender, sealer discord.StringSealer, logger *slog.Logger) *Notifier {
	if sender == nil {
		sender = discord.NewClient(nil)
	}
	if logger == nil {
		logger = slog.Default()
	}
	n := &Notifier{
		store:  store,
		sender: sender,
		sealer: sealer,
		logger: logger,
		clock:  func() time.Time { return time.Now().UTC() },
		queue:  make(chan *model.Signal, queueCapacity),
	}
	n.wg.Add(1)
	go n.worker()
	return n
}

// SetCandleFetcher mengaktifkan lampiran potongan chart HTF/LTF pada kartu sinyal.
func (n *Notifier) SetCandleFetcher(fn CandleFetcher) {
	if n == nil {
		return
	}
	n.mu.Lock()
	n.candleFetcher = fn
	n.mu.Unlock()
}

// Close menghentikan worker dan menunggu antrean tersisa selesai.
func (n *Notifier) Close() {
	if n == nil {
		return
	}
	close(n.queue)
	n.wg.Wait()
}

// NotifySignal memasukkan sinyal READY ke antrean tanpa memblokir runner.
func (n *Notifier) NotifySignal(sig *model.Signal) {
	if n == nil || sig == nil {
		return
	}
	copySig := *sig
	select {
	case n.queue <- &copySig:
	default:
		n.logger.Warn("antrean siaran discord penuh, sinyal dilewati",
			"evt", "discord.antrean.penuh", "signal_id", sig.SignalID, "symbol", sig.Symbol)
	}
}

func (n *Notifier) worker() {
	defer n.wg.Done()
	for sig := range n.queue {
		n.processSignal(sig)
	}
}

func (n *Notifier) loadConfig(ctx context.Context) (discord.SignalConfig, string, bool) {
	now := n.clock()
	n.mu.RLock()
	if now.Before(n.cachedExp) {
		cfg := n.cachedCfg
		n.mu.RUnlock()
		return n.resolveConfig(cfg)
	}
	n.mu.RUnlock()

	raw, err := n.store.LoadSetting(ctx, discord.SettingKeyConfig)
	if err != nil {
		n.logger.Warn("gagal membaca konfigurasi discord", "evt", "discord.config.gagal", "error", err.Error())
		return discord.DefaultConfig(), "", false
	}
	cfg := discord.ParseConfig(raw)

	n.mu.Lock()
	n.cachedCfg = cfg
	n.cachedExp = now.Add(configCacheTTL)
	n.mu.Unlock()

	return n.resolveConfig(cfg)
}

func (n *Notifier) resolveConfig(cfg discord.SignalConfig) (discord.SignalConfig, string, bool) {
	if !cfg.Enabled || strings.TrimSpace(cfg.WebhookURLEnc) == "" {
		return cfg, "", false
	}
	webhookURL, err := discord.OpenWebhook(n.sealer, cfg.WebhookURLEnc)
	if err != nil || strings.TrimSpace(webhookURL) == "" {
		n.logger.Warn("webhook discord tidak bisa dibuka", "evt", "discord.webhook.gagal")
		return cfg, "", false
	}
	return cfg, webhookURL, true
}

func (n *Notifier) processSignal(sig *model.Signal) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	cfg, webhookURL, ok := n.loadConfig(ctx)
	if !ok || !cfg.MatchesSignal(sig) {
		return
	}

	already, err := n.store.HasBroadcast(ctx, sig.SignalID)
	if err != nil || already {
		return
	}

	now := n.clock()
	dateWIB := discord.TradingDateKey(now)
	sentToday, err := n.store.CountSentOnDate(ctx, dateWIB)
	if err != nil {
		n.logger.Warn("gagal memeriksa kuota harian discord", "evt", "discord.kuota.gagal", "error", err.Error())
		return
	}
	if cfg.MaxDailySignals > 0 && int(sentToday) >= cfg.MaxDailySignals {
		return
	}

	cycleKey := discord.CanonicalCycle(sig.Htf, sig.Ltf)
	cycleLimit := cfg.LimitForCycle(sig.Htf, sig.Ltf)
	var cycleSentToday int64
	if cycleKey != "" {
		byCycle, err := n.store.CountSentByCycleOnDate(ctx, dateWIB)
		if err != nil {
			n.logger.Warn("gagal memeriksa kuota cycle discord", "evt", "discord.kuota_cycle.gagal", "error", err.Error())
			return
		}
		cycleSentToday = byCycle[cycleKey]
		if cycleLimit > 0 && int(cycleSentToday) >= cycleLimit {
			return
		}
	}

	dup, err := n.store.HasRecentDuplicate(ctx, sig.Symbol, sig.Direction, sig.StrategyVersion, sig.Htf, sig.Ltf, now.Add(-crossFeedDedupWin))
	if err != nil || dup {
		return
	}

	dailySeq := int(sentToday) + 1
	cycleSeq := int(cycleSentToday) + 1

	embed := discord.BuildSignalEmbedWithMeta(sig, discord.SignalEmbedMeta{
		DailySeq:   dailySeq,
		DailyLimit: cfg.MaxDailySignals,
		CycleSeq:   cycleSeq,
		CycleLimit: cycleLimit,
	})

	chartAtt := n.buildChartAttachment(ctx, sig)
	msgID, channelID, err := n.sendWithMeta(ctx, webhookURL, embed, chartAtt)
	if err != nil {
		n.logger.Warn("gagal mengirim sinyal ke discord",
			"evt", "discord.kirim.gagal",
			"signal_id", sig.SignalID, "symbol", sig.Symbol, "error", err.Error())
		return
	}

	meta := n.webhookMeta(ctx, webhookURL)
	if channelID == "" {
		channelID = meta.ChannelID
	}

	// Best-effort: tandai sinyal yang baru masuk dengan reaction 🔄 🇷 🇺 🇳 lewat bot ILA AI.
	if reactor, ok := n.sender.(reactionSender); ok && reactor.HasBotToken() && channelID != "" && msgID != "" {
		if reactErr := reactor.AddRunningReactions(ctx, channelID, msgID); reactErr != nil {
			n.logger.Warn("gagal menambah reaction running discord",
				"evt", "discord.running.react.gagal", "signal_id", sig.SignalID, "message_id", msgID, "error", reactErr.Error())
		}
	}

	rec := &model.DiscordBroadcast{
		SignalID:        sig.SignalID,
		Symbol:          sig.Symbol,
		FeedSource:      sig.FeedSource,
		StrategyVersion: sig.StrategyVersion,
		Htf:             sig.Htf,
		Ltf:             sig.Ltf,
		Direction:       sig.Direction,
		EntryPrice:      sig.EntryPrice,
		StopLoss:        sig.StopLoss,
		TakeProfit:      sig.TakeProfit,
		RiskReward:      sig.RiskReward,
		DailySeq:        dailySeq,
		CycleSeq:        cycleSeq,
		CycleLimit:      cycleLimit,
		MessageID:       msgID,
		ChannelID:       channelID,
		GuildID:         meta.GuildID,
		SentDate:        dateWIB,
		SentAt:          now,
	}
	if err := n.store.RecordBroadcast(ctx, rec); err != nil {
		n.logger.Warn("sinyal terkirim ke discord tetapi gagal dicatat",
			"evt", "discord.catat.gagal", "signal_id", sig.SignalID, "error", err.Error())
		return
	}
	n.logger.Info("sinyal terkirim ke discord",
		"evt", "discord.kirim.ok", "signal_id", sig.SignalID, "symbol", sig.Symbol,
		"date_wib", dateWIB, "daily_seq", dailySeq, "cycle_seq", cycleSeq, "cycle_limit", cycleLimit)
}

func (n *Notifier) buildChartAttachment(ctx context.Context, sig *model.Signal) *discord.Attachment {
	n.mu.RLock()
	fetcher := n.candleFetcher
	n.mu.RUnlock()
	if fetcher == nil || sig == nil {
		return nil
	}
	htfTF := strings.TrimSpace(sig.Htf)
	ltfTF := strings.TrimSpace(sig.Ltf)
	if htfTF == "" && ltfTF == "" {
		return nil
	}

	fetchCtx, cancel := context.WithTimeout(ctx, chartFetchTimeout)
	defer cancel()

	var (
		htfCandles []market.Candle
		ltfCandles []market.Candle
		htfErr     error
		ltfErr     error
		wg         sync.WaitGroup
	)
	if htfTF != "" {
		wg.Add(1)
		go func() {
			defer wg.Done()
			htfCandles, htfErr = fetcher(fetchCtx, sig.Symbol, sig.FeedSource, htfTF, 60)
		}()
	}
	if ltfTF != "" {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ltfCandles, ltfErr = fetcher(fetchCtx, sig.Symbol, sig.FeedSource, ltfTF, 80)
		}()
	}
	wg.Wait()

	if htfErr != nil {
		n.logger.Warn("gagal mengambil candle HTF untuk chart discord",
			"evt", "discord.chart.htf_gagal", "signal_id", sig.SignalID, "tf", htfTF, "error", htfErr.Error())
	}
	if ltfErr != nil {
		n.logger.Warn("gagal mengambil candle LTF untuk chart discord",
			"evt", "discord.chart.ltf_gagal", "signal_id", sig.SignalID, "tf", ltfTF, "error", ltfErr.Error())
	}
	if len(htfCandles) < 2 && len(ltfCandles) < 2 {
		return nil
	}

	pngBytes, err := discord.RenderSignalChartPNG(discord.ChartSnapshotInput{
		Signal:     sig,
		HTFCandles: htfCandles,
		LTFCandles: ltfCandles,
	})
	if err != nil {
		n.logger.Warn("gagal merender gambar chart discord",
			"evt", "discord.chart.render_gagal", "signal_id", sig.SignalID, "error", err.Error())
		return nil
	}
	return &discord.Attachment{
		Filename:    "chart.png",
		ContentType: "image/png",
		Data:        pngBytes,
	}
}

func (n *Notifier) sendWithMeta(ctx context.Context, webhookURL string, embed discord.Embed, att *discord.Attachment) (string, string, error) {
	if att != nil && len(att.Data) > 0 {
		if attSender, ok := n.sender.(attachmentSender); ok {
			res, err := attSender.SendEmbedWithAttachment(ctx, webhookURL, embed, att)
			if err == nil {
				return res.MessageID, res.ChannelID, nil
			}
			n.logger.Warn("gagal mengirim embed dengan lampiran chart, fallback ke teks",
				"evt", "discord.chart.fallback", "error", err.Error())
		}
	}
	if ext, ok := n.sender.(extendedSender); ok {
		res, err := ext.SendEmbedWithMeta(ctx, webhookURL, embed)
		if err != nil {
			return "", "", err
		}
		return res.MessageID, res.ChannelID, nil
	}
	id, err := n.sender.SendEmbed(ctx, webhookURL, embed)
	return id, "", err
}

func (n *Notifier) webhookMeta(ctx context.Context, webhookURL string) discord.WebhookMeta {
	n.mu.RLock()
	if n.cachedMetaURL == webhookURL && (n.cachedMeta.GuildID != "" || n.cachedMeta.ChannelID != "") {
		m := n.cachedMeta
		n.mu.RUnlock()
		return m
	}
	n.mu.RUnlock()

	ext, ok := n.sender.(extendedSender)
	if !ok {
		return discord.WebhookMeta{}
	}
	meta, err := ext.FetchWebhookMeta(ctx, webhookURL)
	if err != nil {
		return discord.WebhookMeta{}
	}
	n.mu.Lock()
	n.cachedMetaURL = webhookURL
	n.cachedMeta = meta
	n.mu.Unlock()
	return meta
}

// MaybeSendOutcomeUpdates memeriksa sinyal Discord yang baru menyentuh TP atau SL,
// mengirim alert hasil beserta jump link ke pesan entry, dan memperbarui status
// pada kartu entry aslinya.
func (n *Notifier) MaybeSendOutcomeUpdates(ctx context.Context) {
	if n == nil {
		return
	}
	cfg, webhookURL, ok := n.loadConfig(ctx)
	if !ok {
		return
	}

	reactor, hasReactor := n.sender.(reactionSender)
	canReact := hasReactor && reactor.HasBotToken()
	if !cfg.OutcomeAlertEnabled && !canReact {
		return
	}

	now := n.clock()
	rows, err := n.store.ListPendingOutcomeAlerts(ctx, now.AddDate(0, 0, -outcomeAlertLookbackDays), 20)
	if err != nil {
		n.logger.Warn("gagal memeriksa hasil TP/SL discord",
			"evt", "discord.outcome.query.gagal", "error", err.Error())
		return
	}
	if len(rows) == 0 {
		return
	}

	fallbackMeta := n.webhookMeta(ctx, webhookURL)
	ext, hasExt := n.sender.(extendedSender)

	for _, r := range rows {
		status := strings.ToUpper(strings.TrimSpace(r.EvalStatus))
		if status != model.EvalTP && status != model.EvalSL {
			continue
		}

		guildID := r.GuildID
		if guildID == "" {
			guildID = fallbackMeta.GuildID
		}
		channelID := r.ChannelID
		if channelID == "" {
			channelID = fallbackMeta.ChannelID
		}
		closedAt := now
		if r.EvalAt != nil && !r.EvalAt.IsZero() {
			closedAt = *r.EvalAt
		}

		if cfg.OutcomeAlertEnabled {
			outcomeEmbed := discord.BuildOutcomeEmbed(discord.OutcomeEmbedInput{
				Symbol:          r.Symbol,
				Direction:       r.Direction,
				StrategyVersion: r.StrategyVersion,
				Htf:             r.Htf,
				Ltf:             r.Ltf,
				EntryPrice:      r.EntryPrice,
				StopLoss:        r.StopLoss,
				TakeProfit:      r.TakeProfit,
				RiskReward:      r.RiskReward,
				DailySeq:        r.DailySeq,
				CycleSeq:        r.CycleSeq,
				CycleLimit:      r.CycleLimit,
				OutcomeStatus:   status,
				OutcomeR:        r.EvalRLower,
				SentAt:          r.SentAt,
				ClosedAt:        closedAt,
				GuildID:         guildID,
				ChannelID:       channelID,
				MessageID:       r.MessageID,
			})

			if _, err := n.sender.SendEmbed(ctx, webhookURL, outcomeEmbed); err != nil {
				n.logger.Warn("gagal mengirim alert TP/SL ke discord",
					"evt", "discord.outcome.kirim.gagal", "signal_id", r.SignalID, "status", status, "error", err.Error())
				continue
			}

			// Best-effort: perbarui kartu entry asli dengan badge hasil TP/SL.
			if hasExt && strings.TrimSpace(r.MessageID) != "" {
				origSig := &model.Signal{
					SignalID:        r.SignalID,
					Symbol:          r.Symbol,
					FeedSource:      r.FeedSource,
					StrategyVersion: r.StrategyVersion,
					Htf:             r.Htf,
					Ltf:             r.Ltf,
					Direction:       r.Direction,
					EntryPrice:      r.EntryPrice,
					StopLoss:        r.StopLoss,
					TakeProfit:      r.TakeProfit,
					RiskReward:      r.RiskReward,
					PublishedAt:     r.SentAt,
				}
				updatedEntry := discord.BuildSignalEmbedWithMeta(origSig, discord.SignalEmbedMeta{
					DailySeq:   r.DailySeq,
					DailyLimit: cfg.MaxDailySignals,
					CycleSeq:   r.CycleSeq,
					CycleLimit: r.CycleLimit,
					Outcome:    status,
					OutcomeR:   r.EvalRLower,
				})
				if editErr := ext.EditEmbed(ctx, webhookURL, r.MessageID, updatedEntry); editErr != nil {
					n.logger.Warn("gagal memperbarui status kartu entry discord",
						"evt", "discord.outcome.edit.gagal", "signal_id", r.SignalID, "message_id", r.MessageID, "error", editErr.Error())
				}
			}

			// Best-effort: tambah reaction 🇹 🇵 / 🇸 🇱 di pesan sinyal asli lewat bot ILA AI.
			if canReact && channelID != "" && strings.TrimSpace(r.MessageID) != "" {
				if reactErr := reactor.AddOutcomeReactions(ctx, channelID, r.MessageID, status); reactErr != nil {
					n.logger.Warn("gagal menambah reaction TP/SL discord",
						"evt", "discord.outcome.react.gagal", "signal_id", r.SignalID, "message_id", r.MessageID, "status", status, "error", reactErr.Error())
				}
			}
		} else {
			// Mode reaction-only: tanpa mengirim pesan follow-up baru, cukup react 🇹 🇵 / 🇸 🇱 pada kartu entry asli.
			if channelID == "" || strings.TrimSpace(r.MessageID) == "" {
				continue
			}
			if reactErr := reactor.AddOutcomeReactions(ctx, channelID, r.MessageID, status); reactErr != nil {
				n.logger.Warn("gagal menambah reaction TP/SL discord",
					"evt", "discord.outcome.react.gagal", "signal_id", r.SignalID, "message_id", r.MessageID, "status", status, "error", reactErr.Error())
				continue
			}
		}

		if err := n.store.MarkOutcomeNotified(ctx, r.ID, status, now); err != nil {
			n.logger.Warn("gagal menandai alert TP/SL discord terkirim",
				"evt", "discord.outcome.catat.gagal", "signal_id", r.SignalID, "error", err.Error())
			continue
		}
		// Paksa pengecekan refresh rekap terbuka pada tick ini agar pesan rekap
		// harian/mingguan/bulanan langsung diperbarui setelah call selesai TP/SL.
		n.mu.Lock()
		n.lastRecapRefresh = time.Time{}
		n.mu.Unlock()
		n.logger.Info("hasil sinyal TP/SL diproses ke discord",
			"evt", "discord.outcome.ok", "signal_id", r.SignalID, "symbol", r.Symbol, "status", status,
			"outcome_embed", cfg.OutcomeAlertEnabled, "reacted", canReact)
	}
}

// MaybeSendDailyRecap mengirim rekap harian serta rekap periodik (mingguan,
// bulanan, quarterly, tahunan) satu kali per periode target ketika jam WIB
// sudah melewati jadwal yang dikonfigurasi admin.
func (n *Notifier) MaybeSendDailyRecap(ctx context.Context) {
	if n == nil {
		return
	}
	cfg, webhookURL, ok := n.loadConfig(ctx)
	if !ok || !cfg.RecapEnabled {
		return
	}
	now := n.clock()
	pStore, hasPeriodic := n.store.(periodicRecapStore)

	if now.In(discord.WIBLocation).Hour() >= cfg.RecapHourWIB {
		targetDate := discord.RecapTargetDate(now, cfg.RecapHourWIB)
		lastDate, err := n.store.LoadSetting(ctx, discord.SettingKeyLastRecapDate)
		if err != nil {
			n.logger.Warn("gagal membaca tanggal rekap terakhir discord", "evt", "discord.rekap.cek.gagal", "error", err.Error())
		} else if strings.TrimSpace(lastDate) != targetDate {
			rows, qErr := n.store.ListForRecapDate(ctx, targetDate)
			if qErr != nil {
				n.logger.Warn("gagal mengambil data rekap discord", "evt", "discord.rekap.query.gagal", "error", qErr.Error())
			} else {
				items := toRecapItems(rows)
				carryOvers := n.loadCarryOvers(ctx, webhookURL, targetDate, targetDate)
				msgID := ""
				sendOK := true
				if len(items) > 0 || len(carryOvers) > 0 {
					embed := discord.BuildRecapEmbed(targetDate, items, carryOvers...)
					sentID, sendErr := n.sender.SendEmbed(ctx, webhookURL, embed)
					if sendErr != nil {
						sendOK = false
						n.logger.Warn("gagal mengirim rekap harian discord",
							"evt", "discord.rekap.kirim.gagal", "date_wib", targetDate, "error", sendErr.Error())
					} else {
						msgID = sentID
						n.logger.Info("rekap harian terkirim ke discord",
							"evt", "discord.rekap.ok", "date_wib", targetDate, "signals", len(items), "carry_overs", len(carryOvers))
					}
				}
				if sendOK {
					if hasPeriodic {
						win := discord.DailyRecapWindow(targetDate)
						stats := discord.ComputeRecapStats(win, items)
						if recErr := pStore.RecordRecapLog(ctx, buildRecapLogRecord(win, stats, msgID, now)); recErr != nil {
							n.logger.Warn("gagal mencatat arsip rekap harian discord",
								"evt", "discord.rekap.arsip.gagal", "period_key", win.PeriodKey, "error", recErr.Error())
						}
					}
					if saveErr := n.store.SaveSetting(ctx, discord.SettingKeyLastRecapDate, targetDate, "rekap harian otomatis", "runner"); saveErr != nil {
						n.logger.Warn("gagal menyimpan penanda tanggal rekap discord",
							"evt", "discord.rekap.simpan.gagal", "date_wib", targetDate, "error", saveErr.Error())
					}
				}
			}
		}
	}

	if hasPeriodic {
		n.maybeSendPeriodicRecaps(ctx, pStore, cfg, webhookURL, now)
	}
	if rStore, hasRefresh := n.store.(openRecapRefreshStore); hasRefresh {
		n.maybeRefreshOpenRecaps(ctx, rStore, webhookURL, now)
	}
}

func (n *Notifier) maybeRefreshOpenRecaps(
	ctx context.Context,
	rStore openRecapRefreshStore,
	webhookURL string,
	now time.Time,
) {
	n.mu.RLock()
	last := n.lastRecapRefresh
	n.mu.RUnlock()
	if !last.IsZero() && now.Sub(last) < openRecapRefreshInterval {
		return
	}
	n.mu.Lock()
	n.lastRecapRefresh = now
	n.mu.Unlock()

	openLogs, err := rStore.ListOpenRecapLogs(ctx, now.AddDate(0, 0, -outcomeAlertLookbackDays), 20)
	if err != nil {
		n.logger.Warn("gagal mengambil arsip rekap discord terbuka",
			"evt", "discord.rekap.refresh.query.gagal", "error", err.Error())
		return
	}
	if len(openLogs) == 0 {
		return
	}

	ext, hasExt := n.sender.(extendedSender)
	for _, logRow := range openLogs {
		rows, qErr := rStore.ListForRecapDateRange(ctx, logRow.StartDate, logRow.EndDate)
		if qErr != nil {
			n.logger.Warn("gagal menghitung ulang rekap discord terbuka",
				"evt", "discord.rekap.refresh.data.gagal",
				"period_type", logRow.PeriodType, "period_key", logRow.PeriodKey, "error", qErr.Error())
			continue
		}
		items := toRecapItems(rows)
		win := discord.RecapWindowFromLog(logRow)
		stats := discord.ComputeRecapStats(win, items)
		if !recapStatsChanged(logRow, stats) {
			continue
		}

		if hasExt && strings.TrimSpace(logRow.MessageID) != "" && len(items) > 0 {
			carryOvers := n.loadCarryOvers(ctx, webhookURL, logRow.StartDate, logRow.EndDate)
			var embed discord.Embed
			if logRow.PeriodType == model.RecapPeriodDaily {
				embed = discord.BuildRecapEmbed(logRow.StartDate, items, carryOvers...)
			} else {
				stats.CarryOvers = carryOvers
				embed = discord.BuildPeriodicRecapEmbed(win, stats)
			}
			embed = discord.StampRecapEmbedUpdated(embed, now)
			if editErr := ext.EditEmbed(ctx, webhookURL, logRow.MessageID, embed); editErr != nil {
				// Bila pesan sudah dihapus / webhook berbeda (404/403), tetap sinkronkan DB
				// agar tidak berputar retry permanen. Error jaringan/5xx tetap ditunda ke tick berikutnya.
				if !isPermanentDiscordEditError(editErr) {
					n.logger.Warn("gagal memperbarui pesan rekap discord",
						"evt", "discord.rekap.refresh.edit.gagal",
						"period_type", logRow.PeriodType, "period_key", logRow.PeriodKey,
						"message_id", logRow.MessageID, "error", editErr.Error())
					continue
				}
				n.logger.Warn("pesan rekap discord lama tidak dapat diedit; tetap menyinkronkan arsip DB",
					"evt", "discord.rekap.refresh.edit.permanen",
					"period_type", logRow.PeriodType, "period_key", logRow.PeriodKey,
					"message_id", logRow.MessageID, "error", editErr.Error())
			}
		}

		updated := buildRecapLogRecord(win, stats, logRow.MessageID, logRow.SentAt)
		if updErr := rStore.UpdateRecapLog(ctx, updated); updErr != nil {
			n.logger.Warn("gagal memperbarui arsip rekap discord di DB",
				"evt", "discord.rekap.refresh.simpan.gagal",
				"period_type", logRow.PeriodType, "period_key", logRow.PeriodKey, "error", updErr.Error())
			continue
		}
		n.logger.Info("rekap discord terbuka diperbarui otomatis",
			"evt", "discord.rekap.refresh.ok",
			"period_type", logRow.PeriodType, "period_key", logRow.PeriodKey,
			"message_id", logRow.MessageID,
			"tp", stats.TPCount, "sl", stats.SLCount, "running", stats.RunningCount, "net_r", stats.NetR)
	}
}

func recapStatsChanged(old model.DiscordRecapLog, cur discord.RecapStats) bool {
	return old.TotalSignals != cur.TotalSignals ||
		old.TPCount != cur.TPCount ||
		old.SLCount != cur.SLCount ||
		old.RunningCount != cur.RunningCount ||
		old.NoEntryCount != cur.NoEntryCount ||
		math.Abs(old.NetR-cur.NetR) > 0.005
}

func isPermanentDiscordEditError(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	return strings.Contains(msg, "HTTP 404") || strings.Contains(msg, "HTTP 403") || strings.Contains(msg, "HTTP 401")
}

func (n *Notifier) maybeSendPeriodicRecaps(
	ctx context.Context,
	pStore periodicRecapStore,
	cfg discord.SignalConfig,
	webhookURL string,
	now time.Time,
) {
	windows := discord.DuePeriodicRecapWindows(now, cfg.RecapHourWIB)
	for _, win := range windows {
		sent, err := pStore.HasRecapLog(ctx, win.PeriodType, win.PeriodKey)
		if err != nil {
			n.logger.Warn("gagal memeriksa arsip rekap periodik discord",
				"evt", "discord.rekap.periodik.cek.gagal",
				"period_type", win.PeriodType, "period_key", win.PeriodKey, "error", err.Error())
			continue
		}
		if sent {
			continue
		}
		rows, err := pStore.ListForRecapDateRange(ctx, win.StartDate, win.EndDate)
		if err != nil {
			n.logger.Warn("gagal mengambil data rekap periodik discord",
				"evt", "discord.rekap.periodik.query.gagal",
				"period_type", win.PeriodType, "period_key", win.PeriodKey, "error", err.Error())
			continue
		}
		items := toRecapItems(rows)
		carryOvers := n.loadCarryOvers(ctx, webhookURL, win.StartDate, win.EndDate)
		stats := discord.ComputeRecapStats(win, items)
		stats.CarryOvers = carryOvers
		msgID := ""
		if len(items) > 0 || len(carryOvers) > 0 {
			embed := discord.BuildPeriodicRecapEmbed(win, stats)
			sentID, sendErr := n.sender.SendEmbed(ctx, webhookURL, embed)
			if sendErr != nil {
				n.logger.Warn("gagal mengirim rekap periodik discord",
					"evt", "discord.rekap.periodik.kirim.gagal",
					"period_type", win.PeriodType, "period_key", win.PeriodKey, "error", sendErr.Error())
				continue
			}
			msgID = sentID
			n.logger.Info("rekap periodik terkirim ke discord",
				"evt", "discord.rekap.periodik.ok",
				"period_type", win.PeriodType, "period_key", win.PeriodKey,
				"signals", stats.TotalSignals, "carry_overs", len(carryOvers), "net_r", stats.NetR)
		}
		if recErr := pStore.RecordRecapLog(ctx, buildRecapLogRecord(win, stats, msgID, now)); recErr != nil {
			n.logger.Warn("gagal menyimpan arsip rekap periodik discord",
				"evt", "discord.rekap.periodik.arsip.gagal",
				"period_type", win.PeriodType, "period_key", win.PeriodKey, "error", recErr.Error())
		}
	}
}

func (n *Notifier) loadCarryOvers(ctx context.Context, webhookURL, startDateWIB, endDateWIB string) []discord.RecapCarryOver {
	cStore, ok := n.store.(carryOverRecapStore)
	if !ok {
		return nil
	}
	rows, err := cStore.ListCarryOverClosedInRange(ctx, startDateWIB, endDateWIB)
	if err != nil {
		n.logger.Warn("gagal mengambil data carry-over rekap discord",
			"evt", "discord.rekap.carryover.gagal",
			"start_date", startDateWIB, "end_date", endDateWIB, "error", err.Error())
		return nil
	}
	if len(rows) == 0 {
		return nil
	}
	var fallbackMeta discord.WebhookMeta
	metaLoaded := false
	out := make([]discord.RecapCarryOver, 0, len(rows))
	for _, r := range rows {
		guildID := strings.TrimSpace(r.GuildID)
		channelID := strings.TrimSpace(r.ChannelID)
		msgID := strings.TrimSpace(r.MessageID)
		if msgID != "" && (guildID == "" || channelID == "") {
			if !metaLoaded {
				fallbackMeta = n.webhookMeta(ctx, webhookURL)
				metaLoaded = true
			}
			if guildID == "" {
				guildID = fallbackMeta.GuildID
			}
			if channelID == "" {
				channelID = fallbackMeta.ChannelID
			}
		}
		var closedAt time.Time
		if r.EvalAt != nil && !r.EvalAt.IsZero() {
			closedAt = *r.EvalAt
		} else if r.OutcomeNotifiedAt != nil && !r.OutcomeNotifiedAt.IsZero() {
			closedAt = *r.OutcomeNotifiedAt
		}
		out = append(out, discord.RecapCarryOver{
			Symbol:     r.Symbol,
			Direction:  r.Direction,
			Htf:        r.Htf,
			Ltf:        r.Ltf,
			RiskReward: r.RiskReward,
			EvalStatus: r.EvalStatus,
			EvalRLower: r.EvalRLower,
			SentDate:   r.SentDate,
			ClosedAt:   closedAt,
			DailySeq:   r.DailySeq,
			CycleSeq:   r.CycleSeq,
			GuildID:    guildID,
			ChannelID:  channelID,
			MessageID:  msgID,
		})
	}
	return out
}

func toRecapItems(rows []repository.DiscordBroadcastView) []discord.RecapItem {
	items := make([]discord.RecapItem, 0, len(rows))
	for _, r := range rows {
		items = append(items, discord.RecapItem{
			Symbol:          r.Symbol,
			Direction:       r.Direction,
			StrategyVersion: r.StrategyVersion,
			Htf:             r.Htf,
			Ltf:             r.Ltf,
			RiskReward:      r.RiskReward,
			EvalStatus:      r.EvalStatus,
			EvalRLower:      r.EvalRLower,
			SentDate:        r.SentDate,
		})
	}
	return items
}

func buildRecapLogRecord(win discord.RecapPeriodWindow, stats discord.RecapStats, msgID string, now time.Time) *model.DiscordRecapLog {
	return &model.DiscordRecapLog{
		PeriodType:    win.PeriodType,
		PeriodKey:     win.PeriodKey,
		StartDate:     win.StartDate,
		EndDate:       win.EndDate,
		TotalSignals:  stats.TotalSignals,
		TPCount:       stats.TPCount,
		SLCount:       stats.SLCount,
		RunningCount:  stats.RunningCount,
		NoEntryCount:  stats.NoEntryCount,
		WinRate:       stats.WinRate,
		NetR:          stats.NetR,
		MaxWinStreak:  stats.MaxWinStreak,
		MaxLossStreak: stats.MaxLossStreak,
		MaxDrawdownR:  stats.MaxDrawdownR,
		BreakdownJSON: stats.BreakdownJSON(),
		MessageID:     msgID,
		SentAt:        now,
	}
}
