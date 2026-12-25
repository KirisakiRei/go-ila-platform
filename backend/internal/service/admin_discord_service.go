package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/audit"
	"ila/backend/internal/discord"
	"ila/backend/internal/dto"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/httpx"
)

// DiscordCandleFetcher menarik candle pasar untuk potongan chart pada Test Sinyal.
type DiscordCandleFetcher func(ctx context.Context, symbol, feed, timeframe string, limit int) ([]market.Candle, error)

// AdminDiscordService mengelola konfigurasi dan uji kirim sinyal Discord dari Admin.
type AdminDiscordService interface {
	GetConfig(ctx context.Context) (*dto.DiscordSignalConfigResponse, error)
	UpdateConfig(ctx context.Context, actor AdminActor, req dto.UpdateDiscordSignalConfigRequest) (*dto.DiscordSignalConfigResponse, error)
	SendTestSignal(ctx context.Context, actor AdminActor) error
	SendTestRecap(ctx context.Context, actor AdminActor) error
	BroadcastsPaged(ctx context.Context, filter repository.DiscordBroadcastFilter) ([]dto.DiscordBroadcastItem, dto.PaginationMeta, error)
	SyncDiscordRoles(ctx context.Context, actor AdminActor) (*dto.DiscordRoleSyncReport, error)
}

// DiscordStore adalah kontrak data yang dibutuhkan AdminDiscordService.
type DiscordStore interface {
	LoadSetting(ctx context.Context, key string) (string, error)
	SaveSetting(ctx context.Context, key, value, reason, actorID string) error
	CountSentOnDate(ctx context.Context, dateWIB string) (int64, error)
	CountSentByCycleOnDate(ctx context.Context, dateWIB string) (map[string]int64, error)
	ListForRecapDate(ctx context.Context, dateWIB string) ([]repository.DiscordBroadcastView, error)
	ListRecent(ctx context.Context, limit int) ([]repository.DiscordBroadcastView, error)
	ListBroadcastsPaged(ctx context.Context, filter repository.DiscordBroadcastFilter) ([]repository.DiscordBroadcastView, int64, error)
}

// DiscordPairLister mengambil daftar pair aktif dari katalog untuk pilihan filter.
type DiscordPairLister interface {
	ListPairs(ctx context.Context, filter repository.PairFilter) ([]model.TradingPair, error)
}

// DiscordSender mengirim embed ke webhook Discord.
type DiscordSender interface {
	SendEmbed(ctx context.Context, webhookURL string, embed discord.Embed) (string, error)
}

type discordAttachmentSender interface {
	SendEmbedWithAttachment(ctx context.Context, webhookURL string, embed discord.Embed, att *discord.Attachment) (discord.SendResult, error)
}

type discordRunningReactor interface {
	HasBotToken() bool
	AddRunningReactions(ctx context.Context, channelID, messageID string) error
}

type discordStructuredSignalFinder interface {
	FindLatestStructuredSignal(ctx context.Context, symbols, strategies []string) (*model.Signal, error)
}

// DiscordAIQuotaReader menarik status pemakaian kuota sesi ILA AI Discord dari Runner.
type DiscordAIQuotaReader interface {
	DiscordAIQuota(ctx context.Context) (*discord.AIQuotaStatus, error)
}

type adminDiscordService struct {
	store         DiscordStore
	pairs         DiscordPairLister
	sender        DiscordSender
	sealer        discord.StringSealer
	audit         AdminAudit
	candleFetcher DiscordCandleFetcher
	aiQuota       DiscordAIQuotaReader
	roleSync      DiscordRoleBulkSyncer
	clock         func() time.Time
}

// SetAIQuotaReader memasang pembaca status live sesi ILA AI dari Runner (opsional).
func (s *adminDiscordService) SetAIQuotaReader(r DiscordAIQuotaReader) {
	s.aiQuota = r
}

// SetRoleSyncer memasang layanan sinkronisasi massal role tier Discord (opsional).
func (s *adminDiscordService) SetRoleSyncer(r DiscordRoleBulkSyncer) {
	s.roleSync = r
}

// NewAdminDiscordService merangkai service pengelolaan Discord Signal.
func NewAdminDiscordService(
	store DiscordStore,
	pairs DiscordPairLister,
	sender DiscordSender,
	sealer discord.StringSealer,
	auditRecorder AdminAudit,
	candleFetcher ...DiscordCandleFetcher,
) AdminDiscordService {
	if sender == nil {
		sender = discord.NewClient(nil)
	}
	var fetcher DiscordCandleFetcher
	if len(candleFetcher) > 0 {
		fetcher = candleFetcher[0]
	}
	return &adminDiscordService{
		store:         store,
		pairs:         pairs,
		sender:        sender,
		sealer:        sealer,
		audit:         auditRecorder,
		candleFetcher: fetcher,
		clock:         func() time.Time { return time.Now().UTC() },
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

	todayWIB := discord.TradingDateKey(s.clock())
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
	recent := toDiscordBroadcastItems(recentRows)

	var aiStatus *discord.AIQuotaStatus
	if s.aiQuota != nil {
		st, stErr := s.aiQuota.DiscordAIQuota(ctx)
		if stErr != nil {
			slog.Warn("gagal membaca status kuota ILA AI dari runner", "error", stErr.Error())
		} else if st != nil {
			aiStatus = st
		}
	}

	tierRoleIDs := cfg.TierRoleIDs
	if tierRoleIDs == nil {
		tierRoleIDs = map[string]string{}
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
		AIWindowHours:       cfg.AIWindowHours,
		AIWindowLimit:       cfg.AIWindowLimit,
		AIUserWindowLimit:   cfg.AIUserWindowLimit,
		AIUserCooldownSec:   cfg.AIUserCooldownSec,
		AIQuotaStatus:       aiStatus,
		RoleSyncEnabled:     cfg.RoleSyncEnabled,
		TierRoleIDs:         tierRoleIDs,
		LastRecapDate:       strings.TrimSpace(lastRecap),
		AvailableSymbols:    availSymbols,
		AvailableFeeds:      availFeeds,
		AvailableCycles:     discord.KnownCycles,
		RecentBroadcasts:    recent,
	}, nil
}

func toDiscordBroadcastItems(rows []repository.DiscordBroadcastView) []dto.DiscordBroadcastItem {
	items := make([]dto.DiscordBroadcastItem, 0, len(rows))
	for _, r := range rows {
		items = append(items, dto.DiscordBroadcastItem{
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
	return items
}

func (s *adminDiscordService) BroadcastsPaged(ctx context.Context, filter repository.DiscordBroadcastFilter) ([]dto.DiscordBroadcastItem, dto.PaginationMeta, error) {
	if filter.Page < 1 {
		filter.Page = 1
	}
	if filter.PerPage < 1 {
		filter.PerPage = 10
	}
	if filter.PerPage > 100 {
		filter.PerPage = 100
	}
	rows, total, err := s.store.ListBroadcastsPaged(ctx, filter)
	if err != nil {
		return nil, dto.PaginationMeta{}, err
	}
	meta := dto.NewPaginationMeta(dto.PaginationQuery{
		Page:    filter.Page,
		PerPage: filter.PerPage,
	}, total)
	return toDiscordBroadcastItems(rows), meta, nil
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
		AIWindowHours:       existing.AIWindowHours,
		AIWindowLimit:       existing.AIWindowLimit,
		AIUserWindowLimit:   existing.AIUserWindowLimit,
		AIUserCooldownSec:   existing.AIUserCooldownSec,
		RoleSyncEnabled:     existing.RoleSyncEnabled,
		TierRoleIDs:         existing.TierRoleIDs,
	}
	if req.AIWindowHours != nil {
		next.AIWindowHours = *req.AIWindowHours
	}
	if req.AIWindowLimit != nil {
		next.AIWindowLimit = *req.AIWindowLimit
	}
	if req.AIUserWindowLimit != nil {
		next.AIUserWindowLimit = *req.AIUserWindowLimit
	}
	if req.AIUserCooldownSec != nil {
		next.AIUserCooldownSec = *req.AIUserCooldownSec
	}
	if req.RoleSyncEnabled != nil {
		next.RoleSyncEnabled = *req.RoleSyncEnabled
	}
	if req.TierRoleIDs != nil {
		validatedRoles := make(map[string]string, len(req.TierRoleIDs))
		for rawKey, rawID := range req.TierRoleIDs {
			key := discord.CanonicalTierRoleKey(rawKey)
			if key == "" {
				continue
			}
			trimmedID := strings.TrimSpace(rawID)
			if trimmedID == "" {
				continue
			}
			if !discord.IsValidSnowflake(trimmedID) {
				return nil, httpx.WrapValidation(fmt.Sprintf("Role ID Discord untuk tier %s harus berupa angka snowflake 17-20 digit.", key))
			}
			validatedRoles[key] = trimmedID
		}
		next.TierRoleIDs = validatedRoles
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
				"ai_window_hours":       existing.AIWindowHours,
				"ai_window_limit":       existing.AIWindowLimit,
				"ai_user_window_limit":  existing.AIUserWindowLimit,
				"ai_user_cooldown_sec":  existing.AIUserCooldownSec,
				"role_sync_enabled":     existing.RoleSyncEnabled,
				"tier_role_ids":         existing.TierRoleIDs,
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
				"ai_window_hours":       next.AIWindowHours,
				"ai_window_limit":       next.AIWindowLimit,
				"ai_user_window_limit":  next.AIUserWindowLimit,
				"ai_user_cooldown_sec":  next.AIUserCooldownSec,
				"role_sync_enabled":     next.RoleSyncEnabled,
				"tier_role_ids":         next.TierRoleIDs,
			},
		})
	}

	return s.GetConfig(ctx)
}

func (s *adminDiscordService) SyncDiscordRoles(ctx context.Context, actor AdminActor) (*dto.DiscordRoleSyncReport, error) {
	if s.roleSync == nil {
		return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("sinkronisasi role Discord belum dikonfigurasi di server"))
	}
	report, err := s.roleSync.SyncAllLinked(ctx)
	if err != nil {
		return nil, err
	}
	if s.audit != nil {
		_ = s.audit.Record(ctx, AuditEntry{
			ActorID:    actor.ID,
			Action:     audit.SystemFlagChange,
			TargetType: "system_setting",
			TargetID:   discord.SettingKeyConfig,
			Reason:     "sinkronisasi massal role tier Discord",
			RequestID:  actor.RequestID,
			After: map[string]any{
				"total_linked":       report.TotalLinked,
				"synced":             report.Synced,
				"updated":            report.Updated,
				"skipped_not_member": report.SkippedNotMember,
				"failed":             report.Failed,
			},
		})
	}
	return report, nil
}

func (s *adminDiscordService) SendTestSignal(ctx context.Context, _ AdminActor) error {
	webhookURL, err := s.resolveWebhook(ctx)
	if err != nil {
		return err
	}
	now := s.clock()
	rawCfg, _ := s.store.LoadSetting(ctx, discord.SettingKeyConfig)
	cfg := discord.ParseConfig(rawCfg)

	var sample *model.Signal
	if finder, ok := s.store.(discordStructuredSignalFinder); ok {
		if realSig, findErr := finder.FindLatestStructuredSignal(ctx, cfg.Symbols, cfg.Strategies); findErr == nil && realSig != nil {
			copySig := *realSig
			sample = &copySig
		}
	}

	var htfCandles, ltfCandles []market.Candle
	if sample != nil {
		htfCandles, ltfCandles = s.fetchSignalCandles(ctx, sample.Symbol, sample.FeedSource, sample.Htf, sample.Ltf)
	}
	if sample == nil || (len(htfCandles) < 2 && len(ltfCandles) < 2) {
		sample, htfCandles, ltfCandles = buildSyntheticILA2Sample(cfg, now)
	}

	sampleCycleLimit := cfg.LimitForCycle(sample.Htf, sample.Ltf)
	embed := discord.BuildSignalEmbedWithMeta(sample, discord.SignalEmbedMeta{
		DailySeq:   1,
		DailyLimit: cfg.MaxDailySignals,
		CycleSeq:   1,
		CycleLimit: sampleCycleLimit,
	})
	embed.Title = "[TEST] " + embed.Title

	var att *discord.Attachment
	if pngBytes, renderErr := discord.RenderSignalChartPNG(discord.ChartSnapshotInput{
		Signal:     sample,
		HTFCandles: htfCandles,
		LTFCandles: ltfCandles,
	}); renderErr == nil && len(pngBytes) > 0 {
		att = &discord.Attachment{
			Filename:    "chart.png",
			ContentType: "image/png",
			Data:        pngBytes,
		}
	}

	var msgID, channelID string
	if attSender, ok := s.sender.(discordAttachmentSender); ok && att != nil {
		res, sendErr := attSender.SendEmbedWithAttachment(ctx, webhookURL, embed, att)
		if sendErr != nil {
			return httpx.WrapValidation("Gagal mengirim ke Discord: " + sendErr.Error())
		}
		msgID, channelID = res.MessageID, res.ChannelID
	} else {
		id, sendErr := s.sender.SendEmbed(ctx, webhookURL, embed)
		if sendErr != nil {
			return httpx.WrapValidation("Gagal mengirim ke Discord: " + sendErr.Error())
		}
		msgID = id
	}

	if reactor, ok := s.sender.(discordRunningReactor); ok && reactor.HasBotToken() && channelID != "" && msgID != "" {
		_ = reactor.AddRunningReactions(ctx, channelID, msgID)
	}
	return nil
}

func (s *adminDiscordService) fetchSignalCandles(ctx context.Context, symbol, feed, htf, ltf string) ([]market.Candle, []market.Candle) {
	if s.candleFetcher == nil {
		return nil, nil
	}
	fetchCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	var htfCandles, ltfCandles []market.Candle
	var wg sync.WaitGroup
	if strings.TrimSpace(htf) != "" {
		wg.Add(1)
		go func() {
			defer wg.Done()
			htfCandles, _ = s.candleFetcher(fetchCtx, symbol, feed, htf, 120)
		}()
	}
	if strings.TrimSpace(ltf) != "" {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ltfCandles, _ = s.candleFetcher(fetchCtx, symbol, feed, ltf, 260)
		}()
	}
	wg.Wait()
	return htfCandles, ltfCandles
}

// buildSyntheticILA2Sample membangun contoh ILA 2.0 (BISI FVG -> C2 Sweep -> LTF +CISD)
// yang konsisten secara geometris bila belum ada sinyal asli di database.
func buildSyntheticILA2Sample(cfg discord.SignalConfig, now time.Time) (*model.Signal, []market.Candle, []market.Candle) {
	sym := "XAUUSD"
	if len(cfg.Symbols) > 0 && strings.TrimSpace(cfg.Symbols[0]) != "" {
		sym = strings.ToUpper(strings.TrimSpace(cfg.Symbols[0]))
	}
	feed := "FOREXCOM"
	if len(cfg.FeedSources) > 0 && strings.TrimSpace(cfg.FeedSources[0]) != "" {
		feed = strings.ToUpper(strings.TrimSpace(cfg.FeedSources[0]))
	}
	anchor := now.Truncate(time.Hour)
	htf := make([]market.Candle, 24)
	base := 3760.0
	for i := 0; i < 20; i++ {
		d := 0.9
		if i%3 == 0 {
			d = -0.5
		}
		o := base
		c := base + d
		htf[i] = market.Candle{Time: anchor.Add(-time.Duration(24-i) * time.Hour).Unix(), Open: o, High: maxFloat(o, c) + 0.5, Low: minFloat(o, c) - 0.5, Close: c}
		base = c
	}
	// 3 batang pembentuk BISI FVG (20, 21, 22) + C2 sweep (23) menyapu low candle 22.
	htf[20] = market.Candle{Time: anchor.Add(-4 * time.Hour).Unix(), Open: 3770.0, High: 3772.5, Low: 3769.0, Close: 3772.0}
	htf[21] = market.Candle{Time: anchor.Add(-3 * time.Hour).Unix(), Open: 3772.0, High: 3781.0, Low: 3771.8, Close: 3780.5}
	htf[22] = market.Candle{Time: anchor.Add(-2 * time.Hour).Unix(), Open: 3780.5, High: 3786.0, Low: 3776.0, Close: 3784.0}
	htf[23] = market.Candle{Time: anchor.Add(-1 * time.Hour).Unix(), Open: 3784.0, High: 3785.0, Low: 3773.8, Close: 3778.5}

	ltf := make([]market.Candle, 30)
	lp := 3783.0
	for i := 0; i < 28; i++ {
		d := -0.35
		if i%4 == 0 {
			d = 0.25
		}
		o := lp
		c := lp + d
		ltf[i] = market.Candle{Time: anchor.Add(-time.Duration(30-i) * 5 * time.Minute).Unix(), Open: o, High: maxFloat(o, c) + 0.4, Low: minFloat(o, c) - 0.4, Close: c}
		lp = c
	}
	// Ref candle bearish (28) & break candle +CISD (29) menembus open ref candle (3780.5).
	ltf[28] = market.Candle{Time: anchor.Add(-10 * time.Minute).Unix(), Open: 3780.5, High: 3781.0, Low: 3774.2, Close: 3775.2}
	ltf[29] = market.Candle{Time: anchor.Add(-5 * time.Minute).Unix(), Open: 3775.2, High: 3785.5, Low: 3773.8, Close: 3784.2}

	fvgT := time.Unix(htf[22].Time, 0).UTC().Format(time.RFC3339)
	sweepT := time.Unix(htf[23].Time, 0).UTC().Format(time.RFC3339)
	refT := time.Unix(ltf[28].Time, 0).UTC().Format(time.RFC3339)
	breakT := time.Unix(ltf[29].Time, 0).UTC().Format(time.RFC3339)

	sig := &model.Signal{
		SignalID:        "test-signal",
		Symbol:          sym,
		Direction:       "BUY",
		StrategyVersion: "ila-2.0",
		FeedSource:      feed,
		Htf:             "H1",
		Ltf:             "M5",
		EntryPrice:      3784.20,
		StopLoss:        3773.80,
		TakeProfit:      3805.00,
		RiskReward:      2.0,
		PublishedAt:     anchor,
		ExpiresAt:       anchor.Add(5 * time.Minute),
		HtfSweepJSON:    fmt.Sprintf(`{"detected":true,"direction":"BULLISH","fvg":{"type":"BISI","top":3776.0,"bottom":3772.5,"candle3Time":%q},"sweptCandle":{"timestamp":%q,"low":3776.0,"high":3786.0},"sweepCandle":{"timestamp":%q,"low":3773.8,"high":3785.0},"sweepTime":%q,"stopLoss":3773.8}`, fvgT, fvgT, sweepT, sweepT),
		CisdJSON:        fmt.Sprintf(`{"detected":true,"direction":"BULLISH","refCandle":{"timestamp":%q,"open":3780.5},"breakCandle":{"timestamp":%q,"close":3784.2},"breakTime":%q,"cisdLevel":3780.5,"entryPrice":3784.2}`, refT, breakT, breakT),
	}
	return sig, htf, ltf
}

func minFloat(a, b float64) float64 {
	if a < b {
		return a
	}
	return b
}

func maxFloat(a, b float64) float64 {
	if a > b {
		return a
	}
	return b
}

func (s *adminDiscordService) SendTestRecap(ctx context.Context, _ AdminActor) error {
	webhookURL, err := s.resolveWebhook(ctx)
	if err != nil {
		return err
	}
	todayWIB := discord.TradingDateKey(s.clock())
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
