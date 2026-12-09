package service

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"ila/backend/internal/audit"
	"ila/backend/internal/discord"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/httpx"
)

// AdminDiscordService mengelola konfigurasi dan uji kirim sinyal Discord dari Admin.
type AdminDiscordService interface {
	GetConfig(ctx context.Context) (*dto.DiscordSignalConfigResponse, error)
	UpdateConfig(ctx context.Context, actor AdminActor, req dto.UpdateDiscordSignalConfigRequest) (*dto.DiscordSignalConfigResponse, error)
	SendTestSignal(ctx context.Context, actor AdminActor) error
	SendTestRecap(ctx context.Context, actor AdminActor) error
}

// DiscordStore adalah kontrak data yang dibutuhkan AdminDiscordService.
type DiscordStore interface {
	LoadSetting(ctx context.Context, key string) (string, error)
	SaveSetting(ctx context.Context, key, value, reason, actorID string) error
	CountSentOnDate(ctx context.Context, dateWIB string) (int64, error)
	CountSentByCycleOnDate(ctx context.Context, dateWIB string) (map[string]int64, error)
	ListForRecapDate(ctx context.Context, dateWIB string) ([]repository.DiscordBroadcastView, error)
	ListRecent(ctx context.Context, limit int) ([]repository.DiscordBroadcastView, error)
}

// DiscordPairLister mengambil daftar pair aktif dari katalog untuk pilihan filter.
type DiscordPairLister interface {
	ListPairs(ctx context.Context, filter repository.PairFilter) ([]model.TradingPair, error)
}

// DiscordSender mengirim embed ke webhook Discord.
type DiscordSender interface {
	SendEmbed(ctx context.Context, webhookURL string, embed discord.Embed) (string, error)
}

type adminDiscordService struct {
	store  DiscordStore
	pairs  DiscordPairLister
	sender DiscordSender
	sealer discord.StringSealer
	audit  AdminAudit
	clock  func() time.Time
}

// NewAdminDiscordService merangkai service pengelolaan Discord Signal.
func NewAdminDiscordService(
	store DiscordStore,
	pairs DiscordPairLister,
	sender DiscordSender,
	sealer discord.StringSealer,
	auditRecorder AdminAudit,
) AdminDiscordService {
	if sender == nil {
		sender = discord.NewClient(nil)
	}
	return &adminDiscordService{
		store:  store,
		pairs:  pairs,
		sender: sender,
		sealer: sealer,
		audit:  auditRecorder,
		clock:  func() time.Time { return time.Now().UTC() },
	}
}

func (s *adminDiscordService) GetConfig(ctx context.Context) (*dto.DiscordSignalConfigResponse, error) {
	raw, err := s.store.LoadSetting(ctx, discord.SettingKeyConfig)
	if err != nil {
		return nil, err
	}
	cfg := discord.ParseConfig(raw)

	var masked string
	hasWebhook := false
	if strings.TrimSpace(cfg.WebhookURLEnc) != "" {
		if plain, openErr := discord.OpenWebhook(s.sealer, cfg.WebhookURLEnc); openErr == nil && plain != "" {
			hasWebhook = true
			masked = discord.MaskWebhookURL(plain)
		}
	}

	todayWIB := discord.WIBDateKey(s.clock())
	sentToday, err := s.store.CountSentOnDate(ctx, todayWIB)
	if err != nil {
		return nil, err
	}
	sentByCycle, err := s.store.CountSentByCycleOnDate(ctx, todayWIB)
	if err != nil {
		return nil, err
	}
	if sentByCycle == nil {
		sentByCycle = map[string]int64{}
	}
	lastRecap, _ := s.store.LoadSetting(ctx, discord.SettingKeyLastRecapDate)

	availSymbols, availFeeds := s.loadAvailablePairs(ctx)
	recentRows, err := s.store.ListRecent(ctx, 12)
	if err != nil {
		return nil, err
	}
	recent := make([]dto.DiscordBroadcastItem, 0, len(recentRows))
	for _, r := range recentRows {
		recent = append(recent, dto.DiscordBroadcastItem{
			ID:              r.ID,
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
			SentDate:        r.SentDate,
			SentAt:          r.SentAt.UTC().Format(time.RFC3339),
			EvalStatus:      r.EvalStatus,
			EvalRLower:      r.EvalRLower,
		})
	}

	return &dto.DiscordSignalConfigResponse{
		Enabled:             cfg.Enabled,
		HasWebhook:          hasWebhook,
		WebhookURLMasked:    masked,
		MaxDailySignals:     cfg.MaxDailySignals,
		SentToday:           sentToday,
		SentTodayByCycle:    sentByCycle,
		TodayWIB:            todayWIB,
		Symbols:             cfg.Symbols,
		Strategies:          cfg.Strategies,
		Cycles:              cfg.Cycles,
		CycleLimits:         cfg.CycleLimits,
		FeedSources:         cfg.FeedSources,
		OutcomeAlertEnabled: cfg.OutcomeAlertEnabled,
		RecapEnabled:        cfg.RecapEnabled,
		RecapHourWIB:        cfg.RecapHourWIB,
		LastRecapDate:       strings.TrimSpace(lastRecap),
		AvailableSymbols:    availSymbols,
		AvailableFeeds:      availFeeds,
		AvailableCycles:     discord.KnownCycles,
		RecentBroadcasts:    recent,
	}, nil
}

func (s *adminDiscordService) UpdateConfig(ctx context.Context, actor AdminActor, req dto.UpdateDiscordSignalConfigRequest) (*dto.DiscordSignalConfigResponse, error) {
	raw, err := s.store.LoadSetting(ctx, discord.SettingKeyConfig)
	if err != nil {
		return nil, err
	}
	existing := discord.ParseConfig(raw)

	next := discord.SignalConfig{
		Enabled:             req.Enabled,
		WebhookURLEnc:       existing.WebhookURLEnc,
		MaxDailySignals:     req.MaxDailySignals,
		Symbols:             req.Symbols,
		Strategies:          req.Strategies,
		Cycles:              req.Cycles,
		CycleLimits:         req.CycleLimits,
		FeedSources:         req.FeedSources,
		OutcomeAlertEnabled: req.OutcomeAlertEnabled,
		RecapEnabled:        req.RecapEnabled,
		RecapHourWIB:        req.RecapHourWIB,
	}

	if req.ClearWebhook {
		next.WebhookURLEnc = ""
	} else if trimmed := strings.TrimSpace(req.WebhookURL); trimmed != "" {
		if err := discord.ValidateWebhookURL(trimmed); err != nil {
			return nil, httpx.WrapValidation(err.Error())
		}
		sealed, err := discord.SealWebhook(s.sealer, trimmed)
		if err != nil {
			return nil, err
		}
		next.WebhookURLEnc = sealed
	}

	if next.Enabled && strings.TrimSpace(next.WebhookURLEnc) == "" {
		return nil, httpx.WrapValidation("URL webhook Discord wajib diisi sebelum mengaktifkan siaran.")
	}

	next.Normalize()
	encoded, err := json.Marshal(next)
	if err != nil {
		return nil, fmt.Errorf("marshal konfigurasi discord: %w", err)
	}

	if err := s.store.SaveSetting(ctx, discord.SettingKeyConfig, string(encoded), "pembaruan pengaturan Discord Signal", actor.ID); err != nil {
		return nil, err
	}

	if s.audit != nil {
		_ = s.audit.Record(ctx, AuditEntry{
			ActorID:    actor.ID,
			Action:     audit.SystemFlagChange,
			TargetType: "system_setting",
			TargetID:   discord.SettingKeyConfig,
			Reason:     "pembaruan pengaturan Discord Signal",
			RequestID:  actor.RequestID,
			Before: map[string]any{
				"enabled":               existing.Enabled,
				"max_daily_signals":     existing.MaxDailySignals,
				"outcome_alert_enabled": existing.OutcomeAlertEnabled,
				"recap_enabled":         existing.RecapEnabled,
				"recap_hour_wib":        existing.RecapHourWIB,
			},
			After: map[string]any{
				"enabled":               next.Enabled,
				"max_daily_signals":     next.MaxDailySignals,
				"symbols":               next.Symbols,
				"strategies":            next.Strategies,
				"cycles":                next.Cycles,
				"cycle_limits":          next.CycleLimits,
				"outcome_alert_enabled": next.OutcomeAlertEnabled,
				"recap_enabled":         next.RecapEnabled,
				"recap_hour_wib":        next.RecapHourWIB,
			},
		})
	}

	return s.GetConfig(ctx)
}

func (s *adminDiscordService) SendTestSignal(ctx context.Context, _ AdminActor) error {
	webhookURL, err := s.resolveWebhook(ctx)
	if err != nil {
		return err
	}
	now := s.clock()
	sample := &model.Signal{
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		StrategyVersion: "ila-2.0",
		FeedSource:      "FOREXCOM",
		Htf:             "H4",
		Ltf:             "M15",
		EntryPrice:      2648.50,
		StopLoss:        2641.20,
		TakeProfit:      2663.10,
		RiskReward:      2.0,
		PublishedAt:     now,
		ExpiresAt:       now.Add(15 * time.Minute),
	}
	rawCfg, _ := s.store.LoadSetting(ctx, discord.SettingKeyConfig)
	cfg := discord.ParseConfig(rawCfg)
	sampleCycleLimit := cfg.LimitForCycle(sample.Htf, sample.Ltf)
	embed := discord.BuildSignalEmbedWithMeta(sample, discord.SignalEmbedMeta{
		DailySeq:   1,
		DailyLimit: cfg.MaxDailySignals,
		CycleSeq:   1,
		CycleLimit: sampleCycleLimit,
	})
	embed.Title = "[TEST] " + embed.Title
	if _, err := s.sender.SendEmbed(ctx, webhookURL, embed); err != nil {
		return httpx.WrapValidation("Gagal mengirim ke Discord: " + err.Error())
	}
	return nil
}

func (s *adminDiscordService) SendTestRecap(ctx context.Context, _ AdminActor) error {
	webhookURL, err := s.resolveWebhook(ctx)
	if err != nil {
		return err
	}
	todayWIB := discord.WIBDateKey(s.clock())
	rows, err := s.store.ListForRecapDate(ctx, todayWIB)
	if err != nil {
		return err
	}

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
	isSample := len(items) == 0
	if isSample {
		items = []discord.RecapItem{
			{Symbol: "XAUUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", RiskReward: 2.0, EvalStatus: model.EvalTP, EvalRLower: 2.0},
			{Symbol: "EURUSD", Direction: "SELL", Htf: "H1", Ltf: "M5", RiskReward: 2.0, EvalStatus: model.EvalSL, EvalRLower: -1.0},
			{Symbol: "GBPUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", RiskReward: 2.0, EvalStatus: model.EvalRunning},
		}
	}

	embed := discord.BuildRecapEmbed(todayWIB, items)
	if isSample {
		embed.Title = "[TEST] " + embed.Title
	}
	if _, err := s.sender.SendEmbed(ctx, webhookURL, embed); err != nil {
		return httpx.WrapValidation("Gagal mengirim rekap ke Discord: " + err.Error())
	}
	return nil
}

func (s *adminDiscordService) resolveWebhook(ctx context.Context) (string, error) {
	raw, err := s.store.LoadSetting(ctx, discord.SettingKeyConfig)
	if err != nil {
		return "", err
	}
	cfg := discord.ParseConfig(raw)
	if strings.TrimSpace(cfg.WebhookURLEnc) == "" {
		return "", httpx.WrapValidation("URL webhook Discord belum disimpan.")
	}
	url, err := discord.OpenWebhook(s.sealer, cfg.WebhookURLEnc)
	if err != nil || strings.TrimSpace(url) == "" {
		return "", httpx.WrapValidation("URL webhook Discord tidak dapat dibuka; silakan simpan ulang.")
	}
	return url, nil
}

func (s *adminDiscordService) loadAvailablePairs(ctx context.Context) ([]string, []string) {
	if s.pairs == nil {
		return []string{}, []string{}
	}
	list, err := s.pairs.ListPairs(ctx, repository.PairFilter{OnlyEnabled: true})
	if err != nil {
		return []string{}, []string{}
	}
	symSet := make(map[string]struct{}, len(list))
	feedSet := make(map[string]struct{}, 8)
	for _, p := range list {
		if sym := strings.ToUpper(strings.TrimSpace(p.Symbol)); sym != "" {
			symSet[sym] = struct{}{}
		}
		if feed := strings.ToUpper(strings.TrimSpace(p.FeedSource)); feed != "" {
			feedSet[feed] = struct{}{}
		}
	}
	syms := make([]string, 0, len(symSet))
	for sym := range symSet {
		syms = append(syms, sym)
	}
	feeds := make([]string, 0, len(feedSet))
	for feed := range feedSet {
		feeds = append(feeds, feed)
	}
	sort.Strings(syms)
	sort.Strings(feeds)
	return syms, feeds
}
