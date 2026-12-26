package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"regexp"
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
	"ila/backend/internal/snapshot"
	"ila/backend/pkg/apperror"
)

const (
	showcaseCacheTTL       = 20 * time.Second
	showcaseDiscordTimeout = 8 * time.Second
	showcaseLiveThreshold  = 3 * time.Minute
	showcaseDefaultBaseURL = "https://app.ilatrading.com"
	showcaseColorBuy       = 0x059669 // Emerald 600
	showcaseColorSell      = 0xDC2626 // Red 600
	showcaseColorTP        = 0x10B981 // Emerald 500
	showcaseColorSL        = 0xEF4444 // Red 500
	showcaseColorManual    = 0x64748B // Slate 500
	showcaseColorProtected = 0x0284C7 // Sky 600
)

var showcaseSlugPattern = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

// ShowcasePositionObserver menerima hook lifecycle posisi dari ConnectorService.
type ShowcasePositionObserver interface {
	OnPositionOpened(pos *model.Position)
	OnPositionUpdated(pos *model.Position, eventType string)
	OnPositionClosed(pos *model.Position)
}

// ShowcaseStore adalah kontrak persistensi yang dibutuhkan ShowcaseService.
type ShowcaseStore interface {
	ListAll(ctx context.Context) ([]model.PublicShowcase, error)
	FindByID(ctx context.Context, id string) (*model.PublicShowcase, error)
	FindBySlug(ctx context.Context, slug string) (*model.PublicShowcase, error)
	FindEnabledByAccountID(ctx context.Context, accountID string) ([]model.PublicShowcase, error)
	Create(ctx context.Context, row *model.PublicShowcase) error
	Update(ctx context.Context, row *model.PublicShowcase) error
	Delete(ctx context.Context, id string) error
	ListAccountOptions(ctx context.Context) ([]repository.ShowcaseAccountOptionRow, error)
	FindAccountByID(ctx context.Context, accountID string) (*model.BrokerAccount, error)
	FindAccountState(ctx context.Context, accountID string) (*model.BrokerAccountState, error)
	FindConnectorSession(ctx context.Context, accountID string) (*model.ConnectorSession, error)
	ListOpenPositions(ctx context.Context, accountID string, startedAt time.Time) ([]model.Position, error)
	ListClosedPositionsAll(ctx context.Context, accountID string, startedAt time.Time) ([]model.Position, error)
	ListClosedPositionsPaginated(ctx context.Context, accountID string, startedAt time.Time, filter repository.ShowcaseTradesFilter) ([]model.Position, int64, error)
	FindShowcasePositionByID(ctx context.Context, accountID string, startedAt time.Time, positionID string) (*model.Position, error)
	FindSignalBySignalID(ctx context.Context, signalID string) (*model.Signal, error)
	FindSignalDiscordBroadcast(ctx context.Context, pos model.Position) (*model.DiscordBroadcast, error)
	FindDiscordPost(ctx context.Context, showcaseID, positionID string) (*model.ShowcaseDiscordPost, error)
	UpsertDiscordPost(ctx context.Context, post *model.ShowcaseDiscordPost) error
	FindPendingVPSJobPayload(ctx context.Context, accountID string) (string, string, error)
}

// ShowcaseDiscordClient mengirim dan mengedit embed Discord (Opsi 1).
type ShowcaseDiscordClient interface {
	SendEmbedWithMeta(ctx context.Context, webhookURL string, embed discord.Embed) (discord.SendResult, error)
	EditEmbed(ctx context.Context, webhookURL, messageID string, embed discord.Embed) error
	SendEmbedWithButtons(ctx context.Context, webhookURL string, embed discord.Embed, buttons []discord.LinkButton) (discord.SendResult, error)
	EditEmbedWithButtons(ctx context.Context, webhookURL, messageID string, embed discord.Embed, buttons []discord.LinkButton) error
}

// ShowcaseCandleFetcher menarik candle live untuk grafik posisi OPEN atau fallback CLOSED.
type ShowcaseCandleFetcher func(ctx context.Context, symbol, feed, timeframe string, limit int) ([]market.Candle, error)

// ShowcaseSnapshotReader membaca arsip candle gzip untuk posisi CLOSED.
type ShowcaseSnapshotReader interface {
	FindBySignalOrCanonical(ctx context.Context, signalID, canonicalID string) (*model.SignalCandleSnapshot, error)
}

// ShowcaseService melayani endpoint publik /live/:slug, CRUD Admin, dan Discord Live Broadcaster.
type ShowcaseService interface {
	ShowcasePositionObserver

	// Public API
	GetPublicOverview(ctx context.Context, slug string) (*dto.PublicShowcaseOverviewResponse, error)
	ListPublicTrades(ctx context.Context, slug string, q dto.PublicShowcaseTradesQuery) ([]dto.PublicShowcasePositionItem, dto.PaginationMeta, error)
	GetPublicTradeChart(ctx context.Context, slug, positionID string) (*dto.PublicShowcaseTradeChartResponse, error)

	// Admin API
	ListAdminShowcases(ctx context.Context) ([]dto.AdminShowcaseItem, error)
	ListAccountOptions(ctx context.Context) ([]dto.AdminShowcaseAccountOption, error)
	CreateShowcase(ctx context.Context, actor AdminActor, req dto.AdminShowcaseUpsertRequest) (*dto.AdminShowcaseItem, error)
	UpdateShowcase(ctx context.Context, actor AdminActor, id string, req dto.AdminShowcaseUpsertRequest) (*dto.AdminShowcaseItem, error)
	DeleteShowcase(ctx context.Context, actor AdminActor, id string) error
	TestDiscordWebhook(ctx context.Context, actor AdminActor, id string) error
}

// ShowcaseServiceDeps mengelompokkan dependensi ShowcaseService.
type ShowcaseServiceDeps struct {
	Store         ShowcaseStore
	Snapshots     ShowcaseSnapshotReader
	CandleFetcher ShowcaseCandleFetcher
	Discord       ShowcaseDiscordClient
	Sealer        discord.StringSealer
	Audit         AdminAudit
	Logger        *slog.Logger
	DefaultBase   string
	Clock         func() time.Time
	SyncDiscord   bool // true hanya pada unit test agar goroutine tidak race
}

type cachedShowcaseOverview struct {
	data    *dto.PublicShowcaseOverviewResponse
	expires time.Time
}

type cachedShowcaseChart struct {
	data    *dto.PublicShowcaseTradeChartResponse
	expires time.Time
}

type showcaseService struct {
	store         ShowcaseStore
	snapshots     ShowcaseSnapshotReader
	candleFetcher ShowcaseCandleFetcher
	discordClient ShowcaseDiscordClient
	sealer        discord.StringSealer
	audit         AdminAudit
	logger        *slog.Logger
	defaultBase   string
	clock         func() time.Time
	syncDiscord   bool

	cacheMu       sync.RWMutex
	overviewCache map[string]cachedShowcaseOverview
	chartCache    map[string]cachedShowcaseChart
}

func NewShowcaseService(deps ShowcaseServiceDeps) ShowcaseService {
	dc := deps.Discord
	if dc == nil {
		dc = discord.NewClient(nil)
	}
	clk := deps.Clock
	if clk == nil {
		clk = func() time.Time { return time.Now().UTC() }
	}
	base := strings.TrimRight(strings.TrimSpace(deps.DefaultBase), "/")
	if base == "" {
		base = showcaseDefaultBaseURL
	}
	lg := deps.Logger
	if lg == nil {
		lg = slog.Default()
	}
	return &showcaseService{
		store:         deps.Store,
		snapshots:     deps.Snapshots,
		candleFetcher: deps.CandleFetcher,
		discordClient: dc,
		sealer:        deps.Sealer,
		audit:         deps.Audit,
		logger:        lg,
		defaultBase:   base,
		clock:         clk,
		syncDiscord:   deps.SyncDiscord,
		overviewCache: make(map[string]cachedShowcaseOverview),
		chartCache:    make(map[string]cachedShowcaseChart),
	}
}

// --- Public API ---

func (s *showcaseService) GetPublicOverview(ctx context.Context, slug string) (*dto.PublicShowcaseOverviewResponse, error) {
	normSlug := strings.ToLower(strings.TrimSpace(slug))
	if normSlug == "" {
		return nil, apperror.ErrNotFound
	}

	now := s.clock()
	s.cacheMu.RLock()
	if cached, ok := s.overviewCache[normSlug]; ok && now.Before(cached.expires) {
		s.cacheMu.RUnlock()
		return cached.data, nil
	}
	s.cacheMu.RUnlock()

	sc, err := s.store.FindBySlug(ctx, normSlug)
	if err != nil {
		return nil, err
	}
	if !sc.IsEnabled {
		return nil, apperror.ErrNotFound
	}

	state, _ := s.store.FindAccountState(ctx, sc.BrokerAccountID)
	sess, _ := s.store.FindConnectorSession(ctx, sc.BrokerAccountID)
	openRows, err := s.store.ListOpenPositions(ctx, sc.BrokerAccountID, sc.StartedAt)
	if err != nil {
		return nil, err
	}
	closedRows, err := s.store.ListClosedPositionsAll(ctx, sc.BrokerAccountID, sc.StartedAt)
	if err != nil {
		return nil, err
	}

	currency := normalizeShowcaseCurrency(sc.Currency, state, sess)
	stats, curve := computeShowcaseStatsAndCurve(sc, state, sess, openRows, closedRows)
	isLive, lastSynced := resolveShowcaseConnectivity(state, sess, now)

	openItems := make([]dto.PublicShowcasePositionItem, 0, len(openRows))
	symbolSet := make(map[string]struct{})
	for _, p := range openRows {
		openItems = append(openItems, toPublicPositionItem(p, currency))
		if sym := strings.ToUpper(strings.TrimSpace(p.Symbol)); sym != "" {
			symbolSet[sym] = struct{}{}
		}
	}
	for _, p := range closedRows {
		if sym := strings.ToUpper(strings.TrimSpace(p.Symbol)); sym != "" {
			symbolSet[sym] = struct{}{}
		}
	}
	symbols := make([]string, 0, len(symbolSet))
	for sym := range symbolSet {
		symbols = append(symbols, sym)
	}
	sort.Strings(symbols)

	var investor *dto.PublicShowcaseInvestorAccess
	if strings.TrimSpace(sc.MT5Server) != "" &&
		strings.TrimSpace(sc.MT5Login) != "" &&
		strings.TrimSpace(sc.MT5InvestorPassword) != "" {
		investor = &dto.PublicShowcaseInvestorAccess{
			Server:           sc.MT5Server,
			Login:            sc.MT5Login,
			InvestorPassword: sc.MT5InvestorPassword,
		}
	}

	resp := &dto.PublicShowcaseOverviewResponse{
		Slug:              sc.Slug,
		Title:             sc.Title,
		Subtitle:          sc.Subtitle,
		BrokerDisplayName: sc.BrokerDisplayName,
		AccountTierLabel:  sc.AccountTierLabel,
		Currency:          currency,
		StartedAt:         sc.StartedAt,
		IsLiveConnected:   isLive,
		LastSyncedAt:      lastSynced,
		Stats:             stats,
		EquityCurve:       curve,
		OpenPositions:     openItems,
		Symbols:           symbols,
		InvestorAccess:    investor,
		GeneratedAt:       now,
	}

	s.cacheMu.Lock()
	s.overviewCache[normSlug] = cachedShowcaseOverview{
		data:    resp,
		expires: now.Add(showcaseCacheTTL),
	}
	s.cacheMu.Unlock()

	return resp, nil
}

func (s *showcaseService) ListPublicTrades(
	ctx context.Context,
	slug string,
	q dto.PublicShowcaseTradesQuery,
) ([]dto.PublicShowcasePositionItem, dto.PaginationMeta, error) {
	sc, err := s.store.FindBySlug(ctx, slug)
	if err != nil {
		return nil, dto.PaginationMeta{}, err
	}
	if !sc.IsEnabled {
		return nil, dto.PaginationMeta{}, apperror.ErrNotFound
	}

	page := q.Page
	if page < 1 {
		page = 1
	}
	perPage := q.PerPage
	if perPage < 1 {
		perPage = 20
	}
	if perPage > 100 {
		perPage = 100
	}

	rows, total, err := s.store.ListClosedPositionsPaginated(ctx, sc.BrokerAccountID, sc.StartedAt, repository.ShowcaseTradesFilter{
		Page:    page,
		PerPage: perPage,
		Symbol:  q.Symbol,
		Status:  q.Status,
	})
	if err != nil {
		return nil, dto.PaginationMeta{}, err
	}

	currency := normalizeShowcaseCurrency(sc.Currency, nil, nil)
	items := make([]dto.PublicShowcasePositionItem, 0, len(rows))
	for _, p := range rows {
		items = append(items, toPublicPositionItem(p, currency))
	}

	totalPages := 0
	if total > 0 {
		totalPages = int(math.Ceil(float64(total) / float64(perPage)))
	}

	return items, dto.PaginationMeta{
		CurrentPage: page,
		PerPage:     perPage,
		TotalItems:  total,
		TotalPages:  totalPages,
	}, nil
}

func (s *showcaseService) GetPublicTradeChart(ctx context.Context, slug, positionID string) (*dto.PublicShowcaseTradeChartResponse, error) {
	normSlug := strings.ToLower(strings.TrimSpace(slug))
	posID := strings.TrimSpace(positionID)
	if normSlug == "" || posID == "" {
		return nil, apperror.ErrNotFound
	}

	cacheKey := normSlug + ":" + posID
	now := s.clock()
	s.cacheMu.RLock()
	if cached, ok := s.chartCache[cacheKey]; ok && now.Before(cached.expires) {
		s.cacheMu.RUnlock()
		return cached.data, nil
	}
	s.cacheMu.RUnlock()

	sc, err := s.store.FindBySlug(ctx, normSlug)
	if err != nil {
		return nil, err
	}
	if !sc.IsEnabled {
		return nil, apperror.ErrNotFound
	}

	pos, err := s.store.FindShowcasePositionByID(ctx, sc.BrokerAccountID, sc.StartedAt, posID)
	if err != nil {
		return nil, err
	}

	var sig *model.Signal
	if strings.TrimSpace(pos.SourceSignalID) != "" {
		sig, _ = s.store.FindSignalBySignalID(ctx, pos.SourceSignalID)
	}

	htf := strings.ToUpper(strings.TrimSpace(pos.Htf))
	ltf := strings.ToUpper(strings.TrimSpace(pos.Ltf))
	feedSource := ""
	canonicalID := ""
	signalSummary := ""
	htfSweepJSON := ""
	cisdJSON := ""
	var publishedAt *time.Time
	if sig != nil {
		if htf == "" {
			htf = strings.ToUpper(strings.TrimSpace(sig.Htf))
		}
		if ltf == "" {
			ltf = strings.ToUpper(strings.TrimSpace(sig.Ltf))
		}
		feedSource = strings.TrimSpace(sig.FeedSource)
		canonicalID = strings.TrimSpace(sig.SetupCanonicalID)
		signalSummary = strings.TrimSpace(sig.Summary)
		htfSweepJSON = strings.TrimSpace(sig.HtfSweepJSON)
		cisdJSON = strings.TrimSpace(sig.CisdJSON)
		if !sig.PublishedAt.IsZero() {
			t := sig.PublishedAt
			publishedAt = &t
		}
	}
	if htf == "" {
		htf = "H4"
	}
	if ltf == "" {
		ltf = "M15"
	}

	var htfCandles, ltfCandles []market.Candle
	isLiveCandles := false

	// Untuk posisi CLOSED, utamakan arsip snapshot gzip agar chart identik dengan momen trade.
	if pos.Status != model.PositionStatusOpen && s.snapshots != nil && (pos.SourceSignalID != "" || canonicalID != "") {
		if snap, snapErr := s.snapshots.FindBySignalOrCanonical(ctx, pos.SourceSignalID, canonicalID); snapErr == nil && snap != nil && len(snap.PayloadGzip) > 0 {
			if decH, decL, decErr := snapshot.DecodeGzip(snap.PayloadGzip); decErr == nil && (len(decH) > 0 || len(decL) > 0) {
				htfCandles = decH
				ltfCandles = decL
				if snap.FeedSource != "" {
					feedSource = snap.FeedSource
				}
				if snap.HTF != "" {
					htf = snap.HTF
				}
				if snap.LTF != "" {
					ltf = snap.LTF
				}
			}
		}
	}

	// Untuk posisi OPEN (atau CLOSED yang belum punya snapshot), tarik candle live dari provider.
	if len(htfCandles) == 0 && len(ltfCandles) == 0 && s.candleFetcher != nil {
		isLiveCandles = true
		if cs, fetchErr := s.candleFetcher(ctx, pos.Symbol, feedSource, htf, 120); fetchErr == nil {
			htfCandles = cs
		}
		if cs, fetchErr := s.candleFetcher(ctx, pos.Symbol, feedSource, ltf, 160); fetchErr == nil {
			ltfCandles = cs
		}
	}

	currency := normalizeShowcaseCurrency(sc.Currency, nil, nil)
	resp := &dto.PublicShowcaseTradeChartResponse{
		Position:      toPublicPositionItem(*pos, currency),
		FeedSource:    feedSource,
		HTF:           htf,
		LTF:           ltf,
		HTFCandles:    mapShowcaseCandles(htfCandles),
		LTFCandles:    mapShowcaseCandles(ltfCandles),
		IsLiveCandles: isLiveCandles,
		SignalSummary: signalSummary,
		HtfSweepJSON:  htfSweepJSON,
		CisdJSON:      cisdJSON,
		PublishedAt:   publishedAt,
	}

	s.cacheMu.Lock()
	s.chartCache[cacheKey] = cachedShowcaseChart{
		data:    resp,
		expires: now.Add(showcaseCacheTTL),
	}
	s.cacheMu.Unlock()

	return resp, nil
}

// --- Admin API ---

func (s *showcaseService) ListAdminShowcases(ctx context.Context) ([]dto.AdminShowcaseItem, error) {
	rows, err := s.store.ListAll(ctx)
	if err != nil {
		return nil, err
	}
	accounts, _ := s.store.ListAccountOptions(ctx)
	accMap := make(map[string]repository.ShowcaseAccountOptionRow, len(accounts))
	for _, a := range accounts {
		accMap[a.ID] = a
	}

	items := make([]dto.AdminShowcaseItem, 0, len(rows))
	for _, sc := range rows {
		acc := accMap[sc.BrokerAccountID]
		items = append(items, s.toAdminShowcaseItem(sc, acc.Label, acc.BrokerType))
	}
	return items, nil
}

func (s *showcaseService) ListAccountOptions(ctx context.Context) ([]dto.AdminShowcaseAccountOption, error) {
	rows, err := s.store.ListAccountOptions(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]dto.AdminShowcaseAccountOption, 0, len(rows))
	for _, r := range rows {
		cur := strings.ToUpper(strings.TrimSpace(r.Currency))
		if cur == "" {
			if model.IsCryptoBrokerType(r.BrokerType) {
				cur = "USDT"
			} else {
				cur = "USD"
			}
		}
		out = append(out, dto.AdminShowcaseAccountOption{
			ID:         r.ID,
			Label:      r.Label,
			BrokerType: r.BrokerType,
			Mode:       r.Mode,
			UserEmail:  r.UserEmail,
			IsActive:   r.IsActive,
			Balance:    r.Balance,
			Currency:   cur,
		})
	}
	return out, nil
}

func (s *showcaseService) CreateShowcase(ctx context.Context, actor AdminActor, req dto.AdminShowcaseUpsertRequest) (*dto.AdminShowcaseItem, error) {
	sc, acc, err := s.prepareShowcaseModel(ctx, nil, req)
	if err != nil {
		return nil, err
	}

	if existing, findErr := s.store.FindBySlug(ctx, sc.Slug); findErr == nil && existing != nil {
		return nil, errors.Join(apperror.ErrConflict, errors.New("slug showcase sudah digunakan"))
	}

	if err := s.store.Create(ctx, sc); err != nil {
		return nil, err
	}

	s.invalidateSlugCache(sc.Slug)
	s.recordAdminAudit(ctx, actor, sc.ID, "Membuat Live Showcase "+sc.Slug, nil, map[string]any{
		"slug":              sc.Slug,
		"broker_account_id": sc.BrokerAccountID,
		"is_enabled":        sc.IsEnabled,
		"discord_enabled":   sc.DiscordEnabled,
	})

	item := s.toAdminShowcaseItem(*sc, acc.Label, acc.BrokerType)
	return &item, nil
}

func (s *showcaseService) UpdateShowcase(ctx context.Context, actor AdminActor, id string, req dto.AdminShowcaseUpsertRequest) (*dto.AdminShowcaseItem, error) {
	existing, err := s.store.FindByID(ctx, id)
	if err != nil {
		return nil, err
	}
	oldSlug := existing.Slug
	before := map[string]any{
		"slug":              existing.Slug,
		"broker_account_id": existing.BrokerAccountID,
		"is_enabled":        existing.IsEnabled,
		"discord_enabled":   existing.DiscordEnabled,
	}

	updated, acc, err := s.prepareShowcaseModel(ctx, existing, req)
	if err != nil {
		return nil, err
	}

	if updated.Slug != oldSlug {
		if dup, findErr := s.store.FindBySlug(ctx, updated.Slug); findErr == nil && dup != nil && dup.ID != existing.ID {
			return nil, errors.Join(apperror.ErrConflict, errors.New("slug showcase sudah digunakan"))
		}
	}

	if err := s.store.Update(ctx, updated); err != nil {
		return nil, err
	}

	s.invalidateSlugCache(oldSlug)
	s.invalidateSlugCache(updated.Slug)
	s.recordAdminAudit(ctx, actor, updated.ID, "Memperbarui Live Showcase "+updated.Slug, before, map[string]any{
		"slug":              updated.Slug,
		"broker_account_id": updated.BrokerAccountID,
		"is_enabled":        updated.IsEnabled,
		"discord_enabled":   updated.DiscordEnabled,
	})

	item := s.toAdminShowcaseItem(*updated, acc.Label, acc.BrokerType)
	return &item, nil
}

func (s *showcaseService) DeleteShowcase(ctx context.Context, actor AdminActor, id string) error {
	existing, err := s.store.FindByID(ctx, id)
	if err != nil {
		return err
	}
	if err := s.store.Delete(ctx, id); err != nil {
		return err
	}
	s.invalidateSlugCache(existing.Slug)
	s.recordAdminAudit(ctx, actor, existing.ID, "Menghapus Live Showcase "+existing.Slug, map[string]any{
		"slug":              existing.Slug,
		"broker_account_id": existing.BrokerAccountID,
	}, nil)
	return nil
}

func (s *showcaseService) TestDiscordWebhook(ctx context.Context, actor AdminActor, id string) error {
	sc, err := s.store.FindByID(ctx, id)
	if err != nil {
		return err
	}
	if strings.TrimSpace(sc.DiscordWebhookEnc) == "" {
		return validation("webhook Discord untuk showcase ini belum dikonfigurasi")
	}
	webhookURL, err := discord.OpenWebhook(s.sealer, sc.DiscordWebhookEnc)
	if err != nil || strings.TrimSpace(webhookURL) == "" {
		return validation("gagal membaca konfigurasi webhook Discord")
	}

	publicURL := s.buildPublicURL(*sc)
	now := s.clock()
	embed := discord.Embed{
		Title:       fmt.Sprintf("Tes Koneksi · %s", sc.Title),
		Description: fmt.Sprintf("Channel untuk **%s** sudah terhubung.\nSetiap transaksi yang dibuka dan ditutup di akun ini akan langsung masuk ke sini.\n\n[Buka halaman pantauan](%s)", sc.Title, publicURL),
		Color:       showcaseColorProtected,
		Fields: []discord.EmbedField{
			{Name: "Akun", Value: fmt.Sprintf("%s · %s", fallbackStr(sc.BrokerDisplayName, "MT5"), fallbackStr(sc.AccountTierLabel, "Demo · MT5")), Inline: true},
			{Name: "Modal Awal", Value: formatMoney(sc.InitialBalance, sc.Currency), Inline: true},
			{Name: "Status", Value: showcaseBoolLabel(sc.IsEnabled, "Aktif", "Belum aktif"), Inline: true},
		},
		Footer:    &discord.EmbedFooter{Text: "ILA Live Trade · Tes Koneksi"},
		Timestamp: now.Format(time.RFC3339),
	}

	if _, err := s.discordClient.SendEmbedWithMeta(ctx, webhookURL, embed); err != nil {
		return fmt.Errorf("gagal mengirim pesan uji ke Discord: %w", err)
	}

	s.recordAdminAudit(ctx, actor, sc.ID, "Uji kirim webhook Discord showcase "+sc.Slug, nil, map[string]any{
		"slug": sc.Slug,
	})
	return nil
}

// --- ShowcasePositionObserver (Hook dari ConnectorService) ---

func (s *showcaseService) OnPositionOpened(pos *model.Position) {
	if pos == nil || pos.IsDryRun || strings.TrimSpace(pos.BrokerAccountID) == "" {
		return
	}
	posCopy := clonePosition(*pos)
	s.runDiscordAsync(func(ctx context.Context) {
		s.handlePositionOpened(ctx, posCopy)
	})
}

func (s *showcaseService) OnPositionUpdated(pos *model.Position, eventType string) {
	if pos == nil || pos.IsDryRun || strings.TrimSpace(pos.BrokerAccountID) == "" {
		return
	}
	posCopy := clonePosition(*pos)
	ev := strings.TrimSpace(eventType)
	s.runDiscordAsync(func(ctx context.Context) {
		s.handlePositionUpdated(ctx, posCopy, ev)
	})
}

func (s *showcaseService) OnPositionClosed(pos *model.Position) {
	if pos == nil || pos.IsDryRun || strings.TrimSpace(pos.BrokerAccountID) == "" {
		return
	}
	posCopy := clonePosition(*pos)
	s.runDiscordAsync(func(ctx context.Context) {
		s.handlePositionClosed(ctx, posCopy)
	})
}

func (s *showcaseService) runDiscordAsync(fn func(ctx context.Context)) {
	run := func() {
		defer func() {
			if r := recover(); r != nil {
				s.logger.Error("panic pada showcase discord broadcaster", "recover", r)
			}
		}()
		ctx, cancel := context.WithTimeout(context.Background(), showcaseDiscordTimeout)
		defer cancel()
		fn(ctx)
	}
	if s.syncDiscord {
		run()
		return
	}
	go run()
}

func (s *showcaseService) handlePositionOpened(ctx context.Context, pos model.Position) {
	showcases, err := s.store.FindEnabledByAccountID(ctx, pos.BrokerAccountID)
	if err != nil || len(showcases) == 0 {
		return
	}
	for _, sc := range showcases {
		s.invalidateSlugCache(sc.Slug)
		if !s.shouldBroadcastToDiscord(sc, pos) {
			continue
		}
		webhookURL, err := discord.OpenWebhook(s.sealer, sc.DiscordWebhookEnc)
		if err != nil || webhookURL == "" {
			continue
		}
		// Idempoten: jangan kirim kartu OPEN dua kali untuk posisi yang sama.
		existing, _ := s.store.FindDiscordPost(ctx, sc.ID, pos.ID)
		if existing != nil && existing.OpenMessageID != "" {
			continue
		}

		embed := s.buildOpenEmbed(sc, pos, "")
		buttons := s.buildShowcaseButtons(sc, s.resolveSignalJumpURL(ctx, pos), false)
		res, err := s.discordClient.SendEmbedWithButtons(ctx, webhookURL, embed, buttons)
		if err != nil {
			s.logger.Warn("gagal kirim Discord OPEN showcase", "slug", sc.Slug, "position_id", pos.ID, "error", err.Error())
			continue
		}
		_ = s.store.UpsertDiscordPost(ctx, &model.ShowcaseDiscordPost{
			ShowcaseID:    sc.ID,
			PositionID:    pos.ID,
			OpenMessageID: res.MessageID,
		})
	}
}

func (s *showcaseService) handlePositionUpdated(ctx context.Context, pos model.Position, eventType string) {
	showcases, err := s.store.FindEnabledByAccountID(ctx, pos.BrokerAccountID)
	if err != nil || len(showcases) == 0 {
		return
	}
	for _, sc := range showcases {
		s.invalidateSlugCache(sc.Slug)
		if !s.shouldBroadcastToDiscord(sc, pos) {
			continue
		}
		post, _ := s.store.FindDiscordPost(ctx, sc.ID, pos.ID)
		if post == nil || post.OpenMessageID == "" || post.ClosedNotifiedAt != nil {
			continue
		}
		webhookURL, err := discord.OpenWebhook(s.sealer, sc.DiscordWebhookEnc)
		if err != nil || webhookURL == "" {
			continue
		}
		note := buildProtectionNote(pos, eventType, sc.Currency)
		embed := s.buildOpenEmbed(sc, pos, note)
		buttons := s.buildShowcaseButtons(sc, s.resolveSignalJumpURL(ctx, pos), false)
		if err := s.discordClient.EditEmbedWithButtons(ctx, webhookURL, post.OpenMessageID, embed, buttons); err != nil {
			s.logger.Warn("gagal edit Discord UPDATE showcase", "slug", sc.Slug, "position_id", pos.ID, "error", err.Error())
		}
	}
}

func (s *showcaseService) handlePositionClosed(ctx context.Context, pos model.Position) {
	showcases, err := s.store.FindEnabledByAccountID(ctx, pos.BrokerAccountID)
	if err != nil || len(showcases) == 0 {
		return
	}
	for _, sc := range showcases {
		s.invalidateSlugCache(sc.Slug)
		if !s.shouldBroadcastToDiscord(sc, pos) {
			continue
		}
		post, _ := s.store.FindDiscordPost(ctx, sc.ID, pos.ID)
		if post != nil && post.ClosedNotifiedAt != nil {
			// Sudah dikirim sebelumnya (idempoten).
			continue
		}
		webhookURL, err := discord.OpenWebhook(s.sealer, sc.DiscordWebhookEnc)
		if err != nil || webhookURL == "" {
			continue
		}

		// Hitung saldo terbaru & tautan sinyal asal sekali untuk kedua pesan CLOSE.
		updatedBalance, totalNetPct := s.resolveUpdatedBalance(ctx, sc)
		closedButtons := s.buildShowcaseButtons(sc, s.resolveSignalJumpURL(ctx, pos), true)

		// Opsi 1 langkah A: edit kartu OPEN asli dengan warna & status akhir jika ada.
		if post != nil && post.OpenMessageID != "" {
			edited := s.buildClosedEditEmbed(sc, pos)
			if editErr := s.discordClient.EditEmbedWithButtons(ctx, webhookURL, post.OpenMessageID, edited, closedButtons); editErr != nil {
				s.logger.Warn("gagal edit kartu OPEN saat CLOSE showcase", "slug", sc.Slug, "position_id", pos.ID, "error", editErr.Error())
			}
		}

		// Opsi 1 langkah B: kirim 1 pesan ringkasan hasil real baru di bawah channel.
		summaryEmbed := s.buildClosedSummaryEmbed(sc, pos, updatedBalance, totalNetPct)
		res, sendErr := s.discordClient.SendEmbedWithButtons(ctx, webhookURL, summaryEmbed, closedButtons)
		if sendErr != nil {
			s.logger.Warn("gagal kirim Discord CLOSE summary showcase", "slug", sc.Slug, "position_id", pos.ID, "error", sendErr.Error())
			continue
		}

		now := s.clock()
		openMsgID := ""
		if post != nil {
			openMsgID = post.OpenMessageID
		}
		_ = s.store.UpsertDiscordPost(ctx, &model.ShowcaseDiscordPost{
			ShowcaseID:       sc.ID,
			PositionID:       pos.ID,
			OpenMessageID:    openMsgID,
			ClosedMessageID:  res.MessageID,
			ClosedNotifiedAt: &now,
		})
	}
}

func (s *showcaseService) shouldBroadcastToDiscord(sc model.PublicShowcase, pos model.Position) bool {
	if !sc.IsEnabled || !sc.DiscordEnabled || strings.TrimSpace(sc.DiscordWebhookEnc) == "" {
		return false
	}
	if !pos.OpenedAt.IsZero() && pos.OpenedAt.Before(sc.StartedAt) {
		return false
	}
	return true
}

func (s *showcaseService) resolveUpdatedBalance(ctx context.Context, sc model.PublicShowcase) (float64, float64) {
	state, _ := s.store.FindAccountState(ctx, sc.BrokerAccountID)
	sess, _ := s.store.FindConnectorSession(ctx, sc.BrokerAccountID)
	closedRows, _ := s.store.ListClosedPositionsAll(ctx, sc.BrokerAccountID, sc.StartedAt)

	balance := pickLiveBalance(sc.InitialBalance, closedRows, state, sess)
	netPct := 0.0
	if sc.InitialBalance > 0 {
		netPct = round2(((balance - sc.InitialBalance) / sc.InitialBalance) * 100)
	}
	return balance, netPct
}

// --- Embed Builders (Opsi 1) ---

func (s *showcaseService) resolveSignalJumpURL(ctx context.Context, pos model.Position) string {
	b, err := s.store.FindSignalDiscordBroadcast(ctx, pos)
	if err != nil || b == nil {
		return ""
	}
	g := strings.TrimSpace(b.GuildID)
	ch := strings.TrimSpace(b.ChannelID)
	msg := strings.TrimSpace(b.MessageID)
	if g == "" || ch == "" || msg == "" {
		return ""
	}
	return fmt.Sprintf("https://discord.com/channels/%s/%s/%s", g, ch, msg)
}

func (s *showcaseService) buildShowcaseButtons(sc model.PublicShowcase, signalURL string, closed bool) []discord.LinkButton {
	buttons := make([]discord.LinkButton, 0, 2)
	if signalURL != "" {
		label := "Lihat Sinyal di #ila-signals"
		if closed {
			label = "Lihat Sinyal Asal"
		}
		buttons = append(buttons, discord.LinkButton{
			Label: label,
			URL:   signalURL,
		})
	}
	if pubURL := s.buildPublicURL(sc); pubURL != "" {
		label := "Pantau Chart & Performa"
		if closed {
			label = "Lihat Chart & Ekuitas"
		}
		buttons = append(buttons, discord.LinkButton{
			Label: label,
			URL:   pubURL,
		})
	}
	return buttons
}

func (s *showcaseService) buildOpenEmbed(sc model.PublicShowcase, pos model.Position, protectionNote string) discord.Embed {
	side := strings.ToUpper(strings.TrimSpace(pos.Direction))
	color := showcaseColorBuy
	sideLabel := "BUY"
	if side == "SELL" {
		color = showcaseColorSell
		sideLabel = "SELL"
	}
	if protectionNote != "" {
		color = showcaseColorProtected
	}

	cycle := formatCycleLabel(pos.Htf, pos.Ltf)

	desc := fmt.Sprintf("Posisi baru dibuka di **%s**.", sc.Title)
	if protectionNote != "" {
		desc += "\n\n" + protectionNote
	}

	riskText := fmt.Sprintf("%.2f lot", pos.LotSize)
	if pos.RiskPercent > 0 {
		riskText += fmt.Sprintf(" (%.2f%%)", pos.RiskPercent)
	}

	fields := []discord.EmbedField{
		{Name: "Entry", Value: "`" + discord.FormatPrice(pos.OpenPrice) + "`", Inline: true},
		{Name: "Stop Loss", Value: "`" + discord.FormatPrice(pos.StopLoss) + "`", Inline: true},
		{Name: "Take Profit", Value: "`" + discord.FormatPrice(pos.TakeProfit) + "`", Inline: true},
		{Name: "Lot & Risiko", Value: riskText, Inline: true},
		{Name: "Cycle & Strategi", Value: fmt.Sprintf("%s · %s", cycle, formatStrategyShort(pos.StrategyVersion)), Inline: true},
		{Name: "Tiket MT5", Value: "`#" + fallbackStr(pos.TicketNumber, "-") + "`", Inline: true},
	}

	ts := pos.OpenedAt
	if ts.IsZero() {
		ts = s.clock()
	}

	return discord.Embed{
		Title:       fmt.Sprintf("OPEN %s · %s", sideLabel, strings.ToUpper(pos.Symbol)),
		Description: desc,
		Color:       color,
		Fields:      fields,
		Footer:      &discord.EmbedFooter{Text: fmt.Sprintf("%s · Posisi berjalan", sc.Title)},
		Timestamp:   ts.UTC().Format(time.RFC3339),
	}
}

func (s *showcaseService) buildClosedEditEmbed(sc model.PublicShowcase, pos model.Position) discord.Embed {
	color, statusLabel := outcomeStyle(pos)
	cur := fallbackStr(pos.Currency, sc.Currency)

	pnlText := formatSignedMoney(pos.ProfitLoss, cur)
	if sc.InitialBalance > 0 {
		pct := (pos.ProfitLoss / sc.InitialBalance) * 100
		pnlText += fmt.Sprintf(" (%+.2f%%)", pct)
	}

	fields := []discord.EmbedField{
		{Name: "Hasil Real", Value: "**" + pnlText + "**", Inline: true},
		{Name: "Hasil R", Value: fmt.Sprintf("**%+.2fR**", pos.OutcomeR), Inline: true},
		{Name: "Entry → Exit", Value: fmt.Sprintf("`%s` → `%s`", discord.FormatPrice(pos.OpenPrice), discord.FormatPrice(pos.ExitPrice)), Inline: true},
		{Name: "Lot", Value: fmt.Sprintf("%.2f lot", fallbackLot(pos)), Inline: true},
		{Name: "Tiket MT5", Value: "`#" + fallbackStr(pos.TicketNumber, "-") + "`", Inline: true},
	}

	ts := s.clock()
	if pos.ClosedAt != nil && !pos.ClosedAt.IsZero() {
		ts = *pos.ClosedAt
	}

	return discord.Embed{
		Title:       fmt.Sprintf("%s · %s %s", statusLabel, strings.ToUpper(pos.Direction), strings.ToUpper(pos.Symbol)),
		Description: fmt.Sprintf("Posisi di **%s** sudah ditutup.", sc.Title),
		Color:       color,
		Fields:      fields,
		Footer:      &discord.EmbedFooter{Text: fmt.Sprintf("%s · Selesai", sc.Title)},
		Timestamp:   ts.UTC().Format(time.RFC3339),
	}
}

func (s *showcaseService) buildClosedSummaryEmbed(sc model.PublicShowcase, pos model.Position, updatedBalance, totalNetPct float64) discord.Embed {
	color, statusLabel := outcomeStyle(pos)
	cur := fallbackStr(pos.Currency, sc.Currency)

	tradePct := 0.0
	if sc.InitialBalance > 0 {
		tradePct = (pos.ProfitLoss / sc.InitialBalance) * 100
	}

	fields := []discord.EmbedField{
		{Name: "Hasil Real", Value: fmt.Sprintf("**%s** (%+.2f%%)", formatSignedMoney(pos.ProfitLoss, cur), tradePct), Inline: true},
		{Name: "Hasil R", Value: fmt.Sprintf("**%+.2fR**", pos.OutcomeR), Inline: true},
		{Name: "Saldo Terkini", Value: fmt.Sprintf("**%s** (%+.2f%%)", formatMoney(updatedBalance, cur), totalNetPct), Inline: true},
		{Name: "Entry → Exit", Value: fmt.Sprintf("`%s` → `%s`", discord.FormatPrice(pos.OpenPrice), discord.FormatPrice(pos.ExitPrice)), Inline: true},
		{Name: "Lot & Cycle", Value: fmt.Sprintf("%.2f lot · %s", fallbackLot(pos), formatCycleLabel(pos.Htf, pos.Ltf)), Inline: true},
		{Name: "Tiket MT5", Value: "`#" + fallbackStr(pos.TicketNumber, "-") + "`", Inline: true},
	}

	ts := s.clock()
	if pos.ClosedAt != nil && !pos.ClosedAt.IsZero() {
		ts = *pos.ClosedAt
	}

	return discord.Embed{
		Title:       fmt.Sprintf("HASIL TRADE · %s · %s %s", statusLabel, strings.ToUpper(pos.Direction), strings.ToUpper(pos.Symbol)),
		Description: fmt.Sprintf("Posisi di **%s** selesai ditutup.", sc.Title),
		Color:       color,
		Fields:      fields,
		Footer:      &discord.EmbedFooter{Text: fmt.Sprintf("%s · %s", sc.Title, fallbackStr(sc.BrokerDisplayName, "MT5"))},
		Timestamp:   ts.UTC().Format(time.RFC3339),
	}
}

// --- Helpers & Validation ---

func (s *showcaseService) prepareShowcaseModel(
	ctx context.Context,
	existing *model.PublicShowcase,
	req dto.AdminShowcaseUpsertRequest,
) (*model.PublicShowcase, *model.BrokerAccount, error) {
	slug := strings.ToLower(strings.TrimSpace(req.Slug))
	if len(slug) < 2 || len(slug) > 64 || !showcaseSlugPattern.MatchString(slug) {
		return nil, nil, validation("slug hanya boleh huruf kecil, angka, dan tanda hubung (2–64 karakter)")
	}

	acc, err := s.store.FindAccountByID(ctx, req.BrokerAccountID)
	if err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return nil, nil, validation("akun broker yang dipilih tidak ditemukan")
		}
		return nil, nil, err
	}

	startedAt := s.clock()
	if existing != nil && !existing.StartedAt.IsZero() {
		startedAt = existing.StartedAt
	}
	if raw := strings.TrimSpace(req.StartedAt); raw != "" {
		parsed, parseErr := parseShowcaseStartTime(raw)
		if parseErr != nil {
			return nil, nil, validation("format tanggal mulai tidak valid (gunakan YYYY-MM-DD atau RFC3339)")
		}
		startedAt = parsed
	}

	mt5Server := strings.TrimSpace(req.MT5Server)
	mt5Login := strings.TrimSpace(req.MT5Login)
	mt5Investor := strings.TrimSpace(req.MT5InvestorPassword)
	filledCount := 0
	if mt5Server != "" {
		filledCount++
	}
	if mt5Login != "" {
		filledCount++
	}
	if mt5Investor != "" {
		filledCount++
	}
	if filledCount > 0 && filledCount < 3 {
		return nil, nil, validation("akses Investor MT5 harus mengisi Server, Login, dan Investor Password secara lengkap, atau kosongkan ketiganya")
	}

	if mt5Investor != "" {
		if err := s.guardInvestorNotMaster(ctx, acc.ID, mt5Investor); err != nil {
			return nil, nil, err
		}
	}

	webhookEnc := ""
	if existing != nil {
		webhookEnc = existing.DiscordWebhookEnc
	}
	rawHook := strings.TrimSpace(req.DiscordWebhookURL)
	if strings.EqualFold(rawHook, "CLEAR") {
		webhookEnc = ""
	} else if rawHook != "" {
		if err := discord.ValidateWebhookURL(rawHook); err != nil {
			return nil, nil, validation(err.Error())
		}
		sealed, sealErr := discord.SealWebhook(s.sealer, rawHook)
		if sealErr != nil {
			return nil, nil, sealErr
		}
		webhookEnc = sealed
	}

	discordEnabled := req.DiscordEnabled
	if strings.EqualFold(rawHook, "CLEAR") {
		discordEnabled = false
	}
	if discordEnabled && strings.TrimSpace(webhookEnc) == "" {
		return nil, nil, validation("URL webhook Discord wajib diisi jika notifikasi Discord diaktifkan")
	}

	currency := strings.ToUpper(strings.TrimSpace(req.Currency))
	if currency == "" {
		if model.IsCryptoBrokerType(acc.BrokerType) {
			currency = "USDT"
		} else {
			currency = "USD"
		}
	}

	tierLabel := strings.TrimSpace(req.AccountTierLabel)
	if tierLabel == "" {
		tierLabel = "Demo · MT5"
	}

	publicBase := strings.TrimRight(strings.TrimSpace(req.PublicBaseURL), "/")
	if publicBase == "" {
		publicBase = s.defaultBase
	}

	var target *model.PublicShowcase
	if existing != nil {
		cp := *existing
		target = &cp
	} else {
		target = &model.PublicShowcase{}
	}

	target.Slug = slug
	target.Title = strings.TrimSpace(req.Title)
	target.Subtitle = strings.TrimSpace(req.Subtitle)
	target.BrokerAccountID = acc.ID
	target.BrokerDisplayName = strings.TrimSpace(req.BrokerDisplayName)
	target.AccountTierLabel = tierLabel
	target.InitialBalance = math.Round(req.InitialBalance*100) / 100
	target.Currency = currency
	target.StartedAt = startedAt
	target.IsEnabled = req.IsEnabled
	target.MT5Server = mt5Server
	target.MT5Login = mt5Login
	target.MT5InvestorPassword = mt5Investor
	target.DiscordEnabled = discordEnabled
	target.DiscordWebhookEnc = webhookEnc
	target.PublicBaseURL = publicBase

	return target, acc, nil
}

// guardInvestorNotMaster memastikan admin tidak keliru menempelkan Master Password
// jika akun ini memiliki job VPS yang payload-nya masih aktif di antrean.
func (s *showcaseService) guardInvestorNotMaster(ctx context.Context, accountID, investorPassword string) error {
	slotID, payloadEnc, err := s.store.FindPendingVPSJobPayload(ctx, accountID)
	if err != nil || slotID == "" || strings.TrimSpace(payloadEnc) == "" || s.sealer == nil {
		return nil
	}
	plain, err := s.sealer.OpenString(payloadEnc, vpsSealerContextPrefix+slotID)
	if err != nil || strings.TrimSpace(plain) == "" {
		return nil
	}
	var jobPayload dto.VPSAgentJobPayload
	if err := json.Unmarshal([]byte(plain), &jobPayload); err != nil {
		return nil
	}
	if jobPayload.BrokerPassword != "" && jobPayload.BrokerPassword == investorPassword {
		return validation("Investor Password tidak boleh sama dengan Master Password akun MT5")
	}
	return nil
}

func (s *showcaseService) toAdminShowcaseItem(sc model.PublicShowcase, accLabel, brokerType string) dto.AdminShowcaseItem {
	return dto.AdminShowcaseItem{
		ID:                       sc.ID,
		Slug:                     sc.Slug,
		Title:                    sc.Title,
		Subtitle:                 sc.Subtitle,
		BrokerAccountID:          sc.BrokerAccountID,
		BrokerAccountLabel:       accLabel,
		BrokerType:               brokerType,
		BrokerDisplayName:        sc.BrokerDisplayName,
		AccountTierLabel:         sc.AccountTierLabel,
		InitialBalance:           sc.InitialBalance,
		Currency:                 sc.Currency,
		StartedAt:                sc.StartedAt,
		IsEnabled:                sc.IsEnabled,
		MT5Server:                sc.MT5Server,
		MT5Login:                 sc.MT5Login,
		MT5InvestorPassword:      sc.MT5InvestorPassword,
		DiscordEnabled:           sc.DiscordEnabled,
		DiscordWebhookConfigured: strings.TrimSpace(sc.DiscordWebhookEnc) != "",
		PublicBaseURL:            sc.PublicBaseURL,
		PublicURL:                s.buildPublicURL(sc),
		CreatedAt:                sc.CreatedAt,
		UpdatedAt:                sc.UpdatedAt,
	}
}

func (s *showcaseService) buildPublicURL(sc model.PublicShowcase) string {
	base := strings.TrimRight(strings.TrimSpace(sc.PublicBaseURL), "/")
	if base == "" {
		base = s.defaultBase
	}
	return base + "/live/" + sc.Slug
}

func (s *showcaseService) invalidateSlugCache(slug string) {
	norm := strings.ToLower(strings.TrimSpace(slug))
	if norm == "" {
		return
	}
	s.cacheMu.Lock()
	delete(s.overviewCache, norm)
	prefix := norm + ":"
	for k := range s.chartCache {
		if strings.HasPrefix(k, prefix) {
			delete(s.chartCache, k)
		}
	}
	s.cacheMu.Unlock()
}

func (s *showcaseService) recordAdminAudit(ctx context.Context, actor AdminActor, targetID, reason string, before, after map[string]any) {
	if s.audit == nil {
		return
	}
	_ = s.audit.Record(ctx, AuditEntry{
		ActorID:    actor.ID,
		ActorType:  "admin",
		Action:     audit.SystemFlagChange,
		TargetType: "public_showcase",
		TargetID:   targetID,
		Reason:     reason,
		Before:     before,
		After:      after,
		RequestID:  actor.RequestID,
		Force:      true,
	})
}

// --- Pure Calculation Helpers ---

func computeShowcaseStatsAndCurve(
	sc *model.PublicShowcase,
	state *model.BrokerAccountState,
	sess *model.ConnectorSession,
	openRows []model.Position,
	closedRows []model.Position,
) (dto.PublicShowcaseStats, []dto.PublicShowcaseEquityPoint) {
	initial := sc.InitialBalance
	running := initial
	peak := initial
	maxDDPct := 0.0

	curve := make([]dto.PublicShowcaseEquityPoint, 0, len(closedRows)+1)
	curve = append(curve, dto.PublicShowcaseEquityPoint{
		Time:    sc.StartedAt,
		Balance: round2(initial),
		PnL:     0,
		R:       0,
	})

	var winCount, lossCount, beCount int
	var grossProfit, grossLoss, totalR, sumClosedPnL float64

	for _, p := range closedRows {
		pnl := p.ProfitLoss
		sumClosedPnL += pnl
		totalR += p.OutcomeR
		running += pnl

		if running > peak {
			peak = running
		}
		if peak > 0 {
			dd := ((peak - running) / peak) * 100
			if dd > maxDDPct {
				maxDDPct = dd
			}
		}

		if pnl > 0 || (pnl == 0 && p.Status == model.PositionStatusClosedTP && p.OutcomeR > 0) {
			winCount++
			if pnl > 0 {
				grossProfit += pnl
			}
		} else if pnl < 0 || (pnl == 0 && p.Status == model.PositionStatusClosedSL && p.OutcomeR < 0) {
			lossCount++
			if pnl < 0 {
				grossLoss += -pnl
			}
		} else {
			beCount++
		}

		ptTime := p.OpenedAt
		if p.ClosedAt != nil && !p.ClosedAt.IsZero() {
			ptTime = *p.ClosedAt
		}
		curve = append(curve, dto.PublicShowcaseEquityPoint{
			Time:    ptTime,
			Balance: round2(running),
			PnL:     round2(pnl),
			R:       round2(p.OutcomeR),
			Symbol:  strings.ToUpper(p.Symbol),
		})
	}

	totalTrades := len(closedRows)
	winRate := 0.0
	if decided := winCount + lossCount; decided > 0 {
		winRate = round2((float64(winCount) / float64(decided)) * 100)
	}
	profitFactor := 0.0
	if grossLoss > 0 {
		profitFactor = round2(grossProfit / grossLoss)
	}

	balance := pickLiveBalance(initial, closedRows, state, sess)
	equity := balance
	floating := 0.0
	if sess != nil && sess.Equity > 0 && sess.Balance > 0 {
		equity = sess.Equity
		floating = round2(sess.Equity - sess.Balance)
	} else if state != nil && state.Equity > 0 && state.Balance > 0 {
		equity = state.Equity
		floating = round2(state.Equity - state.Balance)
	}

	netPnL := round2(sumClosedPnL)
	netPnLPct := 0.0
	if initial > 0 {
		netPnLPct = round2((netPnL / initial) * 100)
	}

	return dto.PublicShowcaseStats{
		InitialBalance: round2(initial),
		Balance:        round2(balance),
		Equity:         round2(equity),
		FloatingPnL:    floating,
		NetPnL:         netPnL,
		NetPnLPct:      netPnLPct,
		TotalR:         round2(totalR),
		TotalTrades:    totalTrades,
		WinCount:       winCount,
		LossCount:      lossCount,
		BreakevenCount: beCount,
		WinRate:        winRate,
		ProfitFactor:   profitFactor,
		MaxDrawdownPct: round2(maxDDPct),
		OpenCount:      len(openRows),
	}, curve
}

func pickLiveBalance(initial float64, closedRows []model.Position, state *model.BrokerAccountState, sess *model.ConnectorSession) float64 {
	if sess != nil && sess.Balance > 0 {
		if state == nil || state.LastSyncedAt == nil || !sess.LastHeartbeatAt.Before(*state.LastSyncedAt) {
			return sess.Balance
		}
	}
	if state != nil && state.Balance > 0 {
		return state.Balance
	}
	bal := initial
	for _, p := range closedRows {
		bal += p.ProfitLoss
	}
	return bal
}

func resolveShowcaseConnectivity(state *model.BrokerAccountState, sess *model.ConnectorSession, now time.Time) (bool, *time.Time) {
	var latest *time.Time
	live := false

	if sess != nil && !sess.LastHeartbeatAt.IsZero() {
		t := sess.LastHeartbeatAt
		latest = &t
		if now.Sub(t) <= showcaseLiveThreshold {
			live = true
		}
	}
	if state != nil && state.LastSyncedAt != nil && !state.LastSyncedAt.IsZero() {
		t := *state.LastSyncedAt
		if latest == nil || t.After(*latest) {
			latest = &t
		}
		if state.Connected && now.Sub(t) <= showcaseLiveThreshold {
			live = true
		}
	}
	return live, latest
}

func normalizeShowcaseCurrency(cfgCurrency string, state *model.BrokerAccountState, sess *model.ConnectorSession) string {
	if c := strings.ToUpper(strings.TrimSpace(cfgCurrency)); c != "" {
		return c
	}
	if sess != nil && strings.TrimSpace(sess.Currency) != "" {
		return strings.ToUpper(strings.TrimSpace(sess.Currency))
	}
	if state != nil && strings.TrimSpace(state.Currency) != "" {
		return strings.ToUpper(strings.TrimSpace(state.Currency))
	}
	return "USD"
}

func toPublicPositionItem(p model.Position, fallbackCurrency string) dto.PublicShowcasePositionItem {
	cur := strings.ToUpper(strings.TrimSpace(p.Currency))
	if cur == "" {
		cur = fallbackCurrency
	}
	return dto.PublicShowcasePositionItem{
		ID:                  p.ID,
		Symbol:              strings.ToUpper(strings.TrimSpace(p.Symbol)),
		StrategyVersion:     p.StrategyVersion,
		Htf:                 strings.ToUpper(strings.TrimSpace(p.Htf)),
		Ltf:                 strings.ToUpper(strings.TrimSpace(p.Ltf)),
		Direction:           strings.ToUpper(strings.TrimSpace(p.Direction)),
		TicketNumber:        p.TicketNumber,
		LotSize:             p.LotSize,
		InitialLotSize:      p.InitialLotSize,
		OpenPrice:           p.OpenPrice,
		SignalEntryPrice:    p.SignalEntryPrice,
		StopLoss:            p.StopLoss,
		InitialStopLoss:     p.InitialStopLoss,
		TakeProfit:          p.TakeProfit,
		ExitPrice:           p.ExitPrice,
		ProfitLoss:          round2(p.ProfitLoss),
		Currency:            cur,
		OutcomeR:            round2(p.OutcomeR),
		RiskPercent:         round2(p.RiskPercent),
		Status:              p.Status,
		BreakevenMovedAt:    p.BreakevenMovedAt,
		PartialClosedAt:     p.PartialClosedAt,
		PartialClosedLot:    p.PartialClosedLot,
		PartialClosedProfit: p.PartialClosedProfit,
		OpenedAt:            p.OpenedAt,
		ClosedAt:            p.ClosedAt,
	}
}

func mapShowcaseCandles(in []market.Candle) []dto.PublicShowcaseCandle {
	if len(in) == 0 {
		return []dto.PublicShowcaseCandle{}
	}
	out := make([]dto.PublicShowcaseCandle, len(in))
	for i, c := range in {
		out[i] = dto.PublicShowcaseCandle{
			Time:  c.Time,
			Open:  c.Open,
			High:  c.High,
			Low:   c.Low,
			Close: c.Close,
		}
	}
	return out
}

func parseShowcaseStartTime(raw string) (time.Time, error) {
	if t, err := time.Parse(time.RFC3339, raw); err == nil {
		return t.UTC(), nil
	}
	if t, err := time.Parse("2006-01-02", raw); err == nil {
		return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC), nil
	}
	return time.Time{}, errors.New("invalid date")
}

func clonePosition(p model.Position) model.Position {
	cp := p
	if p.BreakevenMovedAt != nil {
		t := *p.BreakevenMovedAt
		cp.BreakevenMovedAt = &t
	}
	if p.PartialClosedAt != nil {
		t := *p.PartialClosedAt
		cp.PartialClosedAt = &t
	}
	if p.PartialClosedProfit != nil {
		v := *p.PartialClosedProfit
		cp.PartialClosedProfit = &v
	}
	if p.ClosedAt != nil {
		t := *p.ClosedAt
		cp.ClosedAt = &t
	}
	return cp
}

func buildProtectionNote(pos model.Position, eventType, fallbackCurrency string) string {
	switch eventType {
	case model.ConnectorEventBreakeven:
		return fmt.Sprintf("Stop Loss sudah digeser ke `%s` (Break Even).", discord.FormatPrice(pos.StopLoss))
	case model.ConnectorEventPartialClose:
		cur := fallbackStr(pos.Currency, fallbackCurrency)
		msg := fmt.Sprintf("Sebagian posisi ditutup sebesar %.2f lot (sisa %.2f lot).", pos.PartialClosedLot, pos.LotSize)
		if pos.PartialClosedProfit != nil {
			msg += fmt.Sprintf(" Profit yang dikunci: %s.", formatSignedMoney(*pos.PartialClosedProfit, cur))
		}
		return msg
	default:
		return "Proteksi posisi diperbarui."
	}
}

func outcomeStyle(pos model.Position) (int, string) {
	switch pos.Status {
	case model.PositionStatusClosedTP:
		return showcaseColorTP, "CLOSED TP"
	case model.PositionStatusClosedSL:
		if pos.ProfitLoss >= 0 && pos.BreakevenMovedAt != nil {
			return showcaseColorManual, "CLOSED BE"
		}
		return showcaseColorSL, "CLOSED SL"
	default:
		if pos.ProfitLoss > 0 {
			return showcaseColorTP, "CLOSED MANUAL"
		}
		if pos.ProfitLoss < 0 {
			return showcaseColorSL, "CLOSED MANUAL"
		}
		return showcaseColorManual, "CLOSED MANUAL"
	}
}

func formatCycleLabel(htf, ltf string) string {
	h := strings.ToUpper(strings.TrimSpace(htf))
	l := strings.ToUpper(strings.TrimSpace(ltf))
	if h != "" && l != "" {
		return h + "/" + l
	}
	if h != "" {
		return h
	}
	return "H4/M15"
}

func formatStrategyShort(v string) string {
	s := strings.ToLower(strings.TrimSpace(v))
	switch s {
	case "ila_3_0", "ila3", "ila_3":
		return "ILA 3.0"
	case "ila_2_0", "ila2", "ila_2", "":
		return "ILA 2.0"
	default:
		return strings.ToUpper(strings.ReplaceAll(s, "_", " "))
	}
}

func formatMoney(amount float64, currency string) string {
	cur := strings.ToUpper(strings.TrimSpace(currency))
	if cur == "" || cur == "USD" {
		return fmt.Sprintf("$%.2f", amount)
	}
	return fmt.Sprintf("%.2f %s", amount, cur)
}

func formatSignedMoney(amount float64, currency string) string {
	sign := "+"
	abs := amount
	if amount < 0 {
		sign = "-"
		abs = -amount
	} else if amount == 0 {
		sign = ""
	}
	cur := strings.ToUpper(strings.TrimSpace(currency))
	if cur == "" || cur == "USD" {
		return fmt.Sprintf("%s$%.2f", sign, abs)
	}
	return fmt.Sprintf("%s%.2f %s", sign, abs, cur)
}

func fallbackStr(v, fb string) string {
	if strings.TrimSpace(v) != "" {
		return strings.TrimSpace(v)
	}
	return fb
}

func fallbackLot(pos model.Position) float64 {
	if pos.InitialLotSize > 0 {
		return pos.InitialLotSize
	}
	return pos.LotSize
}

func showcaseBoolLabel(b bool, t, f string) string {
	if b {
		return t
	}
	return f
}
