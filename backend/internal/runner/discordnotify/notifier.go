package discordnotify

import (
	"context"
	"log/slog"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/discord"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

const (
	configCacheTTL    = 10 * time.Second
	crossFeedDedupWin = 30 * time.Minute
	queueCapacity     = 64
)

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
}

// Sender mengirim embed ke webhook Discord.
type Sender interface {
	SendEmbed(ctx context.Context, webhookURL string, embed discord.Embed) (string, error)
}

// Notifier menyiarkan sinyal READY ke Discord secara asinkron dan mengirim
// rekap harian sesuai jadwal WIB tanpa mengganggu eksekusi order broker.
type Notifier struct {
	store  Store
	sender Sender
	sealer discord.StringSealer
	logger *slog.Logger
	clock  func() time.Time

	mu        sync.RWMutex
	cachedCfg discord.SignalConfig
	cachedExp time.Time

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
	dateWIB := discord.WIBDateKey(now)
	if cfg.MaxDailySignals > 0 {
		sentToday, err := n.store.CountSentOnDate(ctx, dateWIB)
		if err != nil {
			n.logger.Warn("gagal memeriksa kuota harian discord", "evt", "discord.kuota.gagal", "error", err.Error())
			return
		}
		if int(sentToday) >= cfg.MaxDailySignals {
			return
		}
	}

	if cycleLimit := cfg.LimitForCycle(sig.Htf, sig.Ltf); cycleLimit > 0 {
		byCycle, err := n.store.CountSentByCycleOnDate(ctx, dateWIB)
		if err != nil {
			n.logger.Warn("gagal memeriksa kuota cycle discord", "evt", "discord.kuota_cycle.gagal", "error", err.Error())
			return
		}
		key := discord.CanonicalCycle(sig.Htf, sig.Ltf)
		if int(byCycle[key]) >= cycleLimit {
			return
		}
	}

	dup, err := n.store.HasRecentDuplicate(ctx, sig.Symbol, sig.Direction, sig.StrategyVersion, sig.Htf, sig.Ltf, now.Add(-crossFeedDedupWin))
	if err != nil || dup {
		return
	}

	embed := discord.BuildSignalEmbed(sig)
	msgID, err := n.sender.SendEmbed(ctx, webhookURL, embed)
	if err != nil {
		n.logger.Warn("gagal mengirim sinyal ke discord",
			"evt", "discord.kirim.gagal",
			"signal_id", sig.SignalID, "symbol", sig.Symbol, "error", err.Error())
		return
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
		MessageID:       msgID,
		SentDate:        dateWIB,
		SentAt:          now,
	}
	if err := n.store.RecordBroadcast(ctx, rec); err != nil {
		n.logger.Warn("sinyal terkirim ke discord tetapi gagal dicatat",
			"evt", "discord.catat.gagal", "signal_id", sig.SignalID, "error", err.Error())
		return
	}
	n.logger.Info("sinyal terkirim ke discord",
		"evt", "discord.kirim.ok", "signal_id", sig.SignalID, "symbol", sig.Symbol, "date_wib", dateWIB)
}

// MaybeSendDailyRecap mengirim rekap harian satu kali per tanggal target ketika
// jam WIB sudah melewati jadwal yang dikonfigurasi admin.
func (n *Notifier) MaybeSendDailyRecap(ctx context.Context) {
	if n == nil {
		return
	}
	cfg, webhookURL, ok := n.loadConfig(ctx)
	if !ok || !cfg.RecapEnabled {
		return
	}

	now := n.clock()
	if now.In(discord.WIBLocation).Hour() < cfg.RecapHourWIB {
		return
	}

	targetDate := discord.RecapTargetDate(now, cfg.RecapHourWIB)
	lastDate, err := n.store.LoadSetting(ctx, discord.SettingKeyLastRecapDate)
	if err != nil {
		n.logger.Warn("gagal membaca tanggal rekap terakhir discord", "evt", "discord.rekap.cek.gagal", "error", err.Error())
		return
	}
	if strings.TrimSpace(lastDate) == targetDate {
		return
	}

	rows, err := n.store.ListForRecapDate(ctx, targetDate)
	if err != nil {
		n.logger.Warn("gagal mengambil data rekap discord", "evt", "discord.rekap.query.gagal", "error", err.Error())
		return
	}

	if len(rows) > 0 {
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
			})
		}
		embed := discord.BuildRecapEmbed(targetDate, items)
		if _, err := n.sender.SendEmbed(ctx, webhookURL, embed); err != nil {
			n.logger.Warn("gagal mengirim rekap harian discord",
				"evt", "discord.rekap.kirim.gagal", "date_wib", targetDate, "error", err.Error())
			return
		}
		n.logger.Info("rekap harian terkirim ke discord",
			"evt", "discord.rekap.ok", "date_wib", targetDate, "signals", len(rows))
	}

	if err := n.store.SaveSetting(ctx, discord.SettingKeyLastRecapDate, targetDate, "rekap harian otomatis", "runner"); err != nil {
		n.logger.Warn("gagal menyimpan penanda tanggal rekap discord",
			"evt", "discord.rekap.simpan.gagal", "date_wib", targetDate, "error", err.Error())
	}
}
