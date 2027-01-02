package router

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"ila/backend/internal/assistant"
	"ila/backend/internal/authstate"
	"ila/backend/internal/authz"
	"ila/backend/internal/config"
	"ila/backend/internal/connector"
	"ila/backend/internal/ctraderapi"
	"ila/backend/internal/discord"
	"ila/backend/internal/fx"
	"ila/backend/internal/handler"
	"ila/backend/internal/market"
	"ila/backend/internal/middleware"
	"ila/backend/internal/model"
	"ila/backend/internal/payment"
	"ila/backend/internal/repository"
	"ila/backend/internal/runner"
	"ila/backend/internal/runnerclient"
	"ila/backend/internal/service"
	"ila/backend/internal/session"
	"ila/backend/internal/settings"
	"ila/backend/internal/telegram"
	"ila/backend/internal/turnstile"
	"ila/backend/pkg/cryptox"
)

// adminPrefix adalah awalan tunggal seluruh endpoint administrasi.
const adminPrefix = "/api/v1/admin"

// emailAccountMaxPerMinute membatasi alur surel (lupa sandi, reset, verifikasi)
// per alamat IP. Endpoint ini mengirim surel, jadi batasnya jauh di bawah
// grup publik lain yang hanya membaca data.
const emailAccountMaxPerMinute = 3

// Billing returns the billing service so a background sweeper can run without
// duplicating the wiring in cmd.
func Billing(cfg *config.Config, db *gorm.DB, logger *slog.Logger) service.BillingService {
	userRepo := repository.NewUserRepository(db)
	billingRepo := repository.NewBillingRepository(db)
	fxService := fx.NewClient()
	registry, err := payment.NewRegistryFromConfig(cfg)
	if err != nil {
		logger.Error("gateway pembayaran tidak dikenal; pembayaran daring dimatikan", "error", err.Error())
		registry = &payment.Registry{Fiat: payment.NewManual(), Crypto: payment.NewManual()}
	}
	pricing := service.NewPricingService(repository.NewPricingRepository(db))
	service.SetPricingFX(pricing, fxService)
	service.SetPricingSubscriptionReader(pricing, billingRepo)
	adminAudit := service.NewAuditRecorder(repository.NewAuditRepository(db))
	svc := service.NewBillingService(userRepo, billingRepo, pricing, billingRepo, registry.Fiat, adminAudit, repository.NewCreditCodeRepository(db))
	service.SetBillingRegistry(svc, registry)
	service.SetBillingFX(svc, fxService)
	service.SetBillingBlockSandboxCheckout(svc, strings.EqualFold(strings.TrimSpace(cfg.AppEnv), "production"))
	discordOAuth := discord.NewOAuthClient(discord.OAuthConfig{
		ClientID:        cfg.DiscordClientID,
		ClientSecret:    cfg.DiscordClientSecret,
		RedirectURI:     cfg.DiscordRedirectURI,
		GuildID:         cfg.DiscordGuildID,
		BotToken:        cfg.DiscordBotToken,
		ServerInviteURL: cfg.DiscordServerInviteURL,
	}, nil)
	discordRoleSync := service.NewDiscordRoleSyncService(repository.NewDiscordRepository(db), userRepo, discordOAuth)
	service.SetBillingDiscordRoleSync(svc, discordRoleSync)
	return svc
}

// SystemOps mengembalikan layanan operasional untuk dipakai proses latar
// seperti watchdog. Disediakan agar cmd tidak perlu merangkai ulang.
func SystemOps(cfg *config.Config, db *gorm.DB, logger *slog.Logger) service.AdminSystemOps {
	flags := settings.NewService(repository.NewSettingsRepository(db), func(key string) string {
		return envFlag(cfg, key)
	})
	return service.NewSystemOpsService(repository.NewSystemRepository(db), repository.NewRunnerRepository(db), flags, service.NewAuditRecorder(repository.NewAuditRepository(db)))
}

// OpsiBackendAPI menyesuaikan perakitan endpoint tanpa mengubah pemanggil lama.
type OpsiBackendAPI func(*konfigurasiBackendAPI)

type konfigurasiBackendAPI struct {
	strategi  *runner.Settings
	tgClient  *telegram.Client
	emailWake func()
	// latar menerima pekerjaan latar yang perlu dijalankan pemanggil.
	latar func([]func(ctx context.Context))
}

// DenganStrategi memakai pengaturan strategi yang sudah dimuat pemanggil.
// Pemanggil yang menyegarkan pengaturan secara berkala (mis. dari katalog
// paket) harus memakai opsi ini agar panel user melihat tahap yang sama.
func DenganStrategi(s *runner.Settings) OpsiBackendAPI {
	return func(k *konfigurasiBackendAPI) { k.strategi = s }
}

// DenganPekerjaanLatar menyerahkan pekerjaan latar (worker, penyapu) ke
// pemanggil alih-alih menjalankannya saat perakitan.
//
// Tanpa opsi ini pekerjaan tetap tidak dijalankan; server hanya melayani HTTP.
// Pemisahan ini mencegah worker ganda saat NewBackendAPI dipanggil lebih dari
// sekali (mis. di pengujian) dan membuat siklus hidupnya jelas dimiliki
// proses utama.
func DenganPekerjaanLatar(terima func([]func(ctx context.Context))) OpsiBackendAPI {
	return func(k *konfigurasiBackendAPI) { k.latar = terima }
}

// DenganTelegramClient memakai klien telegram yang sudah disiapkan pemanggil.
func DenganTelegramClient(c *telegram.Client) OpsiBackendAPI {
	return func(k *konfigurasiBackendAPI) { k.tgClient = c }
}

// DenganEmailWake membangunkan worker email segera setelah surel baru masuk antrean.
func DenganEmailWake(fn func()) OpsiBackendAPI {
	return func(k *konfigurasiBackendAPI) { k.emailWake = fn }
}

// NewBackendAPI merangkai seluruh endpoint backend-api.
// Wiring sengaja dikumpulkan di satu tempat agar alur dependensi terlihat utuh.
func NewBackendAPI(cfg *config.Config, db *gorm.DB, logger *slog.Logger, opsi ...OpsiBackendAPI) *gin.Engine {
	pilihan := konfigurasiBackendAPI{}
	for _, f := range opsi {
		f(&pilihan)
	}

	if cfg.IsProduction() {
		gin.SetMode(gin.ReleaseMode)
	}

	// backgroundWorkers dikumpulkan selama perakitan lalu diserahkan ke
	// pemanggil lewat opsi; tidak dijalankan di sini agar perakitan ulang (mis.
	// di pengujian) tidak menyalakan worker ganda.
	var backgroundWorkers []func(ctx context.Context)

	r := gin.New()
	// Hanya percayai proxy di jaringan internal Docker/loopback (Caddy & cloudflared)
	// supaya X-Forwarded-For kiriman klien tidak bisa memalsukan alamat IP.
	_ = r.SetTrustedProxies([]string{
		"127.0.0.0/8",
		"::1/128",
		"10.0.0.0/8",
		"172.16.0.0/12",
		"192.168.0.0/16",
	})
	r.Use(middleware.RequestID())
	r.Use(middleware.Logger(logger))
	r.Use(middleware.Recovery(logger))
	r.Use(middleware.CORS(cfg.AllowedOrigins))
	r.Use(middleware.ErrorHandler(logger))

	// Repositories
	userRepo := repository.NewUserRepository(db)
	auditRepo := repository.NewAuditRepository(db)
	runnerRepo := repository.NewRunnerRepository(db)
	approvalRepo := repository.NewApprovalTokenRepository(db)
	accountRepo := repository.NewBrokerAccountRepository(db)
	credentialRepo := repository.NewCredentialRepository(db)
	subscriptionRepo := repository.NewSubscriptionRepository(db)
	signalRepo := repository.WithSignalRadarCache(repository.NewSignalRepository(db), 3*time.Second)
	positionRepo := repository.NewPositionRepository(db)
	stateRepo := repository.NewBrokerAccountStateRepository(db)
	onboardingRepo := repository.NewOnboardingTokenRepository(db)
	roleRepo := repository.NewRoleRepository(db)
	legalRepo := repository.NewLegalRepository(db)
	twoFactorRepo := repository.NewTwoFactorRepository(db)

	// Klien Runner: backend-api meminta eksekusi, bukan mengeksekusi sendiri.
	runnerAPI := runnerclient.New(cfg.RunnerBaseURL, cfg.InternalSecret)

	// Kewenangan dibaca dari DB dengan cache pendek (plans/04 §4.3).
	permCache := authz.NewService(repository.NewAuthzLoader(roleRepo))

	// Services
	sessionRepo := repository.NewSessionRepository(db)
	// Kunci untuk secret 2FA; sama dengan master key kredensial broker.
	sealer, sealerErr := cryptox.NewSealer(cfg.MasterKeyVersion, cfg.MasterKey)
	if sealerErr != nil {
		logger.Error("master key tidak sah; endpoint 2FA dinonaktifkan", "error", sealerErr.Error())
	}

	// Legal & 2FA dipakai lintas layanan, jadi dirangkai lebih dulu.
	legalService := service.NewLegalService(legalRepo, auditRepo)
	var twoFactorSvc service.TwoFactorService
	if sealer != nil {
		twoFactorSvc = service.NewTwoFactorService(twoFactorRepo, sealer, userRepo)
	}

	authService := service.WithTwoFactor(
		service.WithLegal(
			service.WithSessionRecorder(
				service.NewAuthService(userRepo, auditRepo, newTokenIssuer(cfg)),
				service.NewSessionRecorder(sessionRepo),
			),
			legalService,
		),
		twoFactorSvc,
		twoFactorRepo,
	)
	sessionService := service.NewSessionService(sessionRepo, userRepo, auditRepo)
	approveService := service.NewApproveService(
		approvalRepo,
		runnerRepo,
		runnerRepo,
		auditRepo,
		runnerAPI,
	)

	// Kredensial broker dienkripsi sebelum menyentuh database.
	keyring, err := cryptox.NewKeyring(cfg.MasterKeyVersion, cfg.MasterKey, cfg.LegacyMasterKeys())
	if err != nil {
		logger.Error("master key tidak sah; endpoint akun dinonaktifkan", "error", err.Error())
	}

	// Katalog pair: sumber kebenaran simbol yang boleh dipilih user.
	pairRepo := repository.NewPairRepository(db)
	pairCatalogService := service.WithPairCatalogCache(service.NewPairCatalogService(pairRepo), 30*time.Second)
	accountPairStrategyRepo := repository.NewAccountPairStrategyRepository(db)
	accountPairTimeframeRepo := repository.NewAccountPairTimeframeRepository(db)
	service.SetApproveAccountFallback(approveService, accountPairTimeframeRepo, accountRepo)

	// Katalog paket adalah sumber kebenaran tahap strategi. Nilai env hanya
	// cadangan bila katalog belum punya barisnya.
	strategiSettings := pilihan.strategi
	if strategiSettings == nil {
		strategiSettings = runner.LoadSettings()
		strategiSettings.Reload(context.Background(), repository.NewTierFeatureReader(db))
	}

	// Flag operasional: nilai database menimpa env, dengan cache 10 detik agar
	// rem darurat berlaku cepat tanpa membebani database (plans/11 I2).
	settingsRepo := repository.NewSettingsRepository(db)
	settingsService := settings.NewService(settingsRepo, func(key string) string {
		return envFlag(cfg, key)
	})
	pricingRepo := repository.NewPricingRepository(db)
	tierFeatures := repository.NewTierFeatureReader(db)
	authService = service.WithAccessModeReader(authService, settingsService.EffectiveAccessMode)
	authService = service.WithTierFeatures(authService, tierFeatures)
	authService = service.WithAuthPromoPairReader(authService, pricingRepo)
	ila3UnderDevFn := func(ctx context.Context) bool {
		return settingsService.Bool(ctx, settings.KeyILA3UnderDevelopment, true)
	}

	connectorRepo := repository.NewConnectorRepository(db)
	connectorHub := connector.NewHub()
	accountService := service.NewAccountService(service.AccountServiceDeps{
		Users:         userRepo,
		Accounts:      accountRepo,
		Credentials:   credentialRepo,
		Subscriptions: subscriptionRepo,
		States:        stateRepo,
		Audit:         auditRepo,
		Sealer:        keyring,
		Strategies:    strategiSettings,
		Revoker:       runnerAPI,
		Legal:         legalService,
		// Batas akun & simbol dibaca dari katalog paket, bukan dari kode.
		Features:     repository.NewTierFeatureReader(db),
		ILA3UnderDev: ila3UnderDevFn,
		// Kunci sidik jari sederajat rahasia server: dipakai mengenali token
		// yang dipakai dua akun sekaligus.
		FingerprintSecret: cfg.InternalSecret,
		CTrader:           ctraderapi.NewClient(cfg.CTraderClientID, cfg.CTraderClientSecret, cfg.CTraderRedirectURI),
		// Katalog pair dikelola admin; user hanya memilih dari daftar itu.
		Catalog:           pairCatalogService,
		Timeframes:        accountPairTimeframeRepo,
		ConnectorSessions: connectorRepo,
		RunnerEgressIP:    cfg.RunnerEgressIP,
	})
	connectorService := service.NewConnectorService(service.ConnectorServiceDeps{
		Repo:                connectorRepo,
		Users:               userRepo,
		Accounts:            accountRepo,
		Credentials:         credentialRepo,
		Subscriptions:       subscriptionRepo,
		Keyring:             keyring,
		CTraderClientID:     cfg.CTraderClientID,
		CTraderClientSecret: cfg.CTraderClientSecret,
		Legal:               legalService,
		Features:            repository.NewTierFeatureReader(db),
		Audit:               auditRepo,
		Hub:                 connectorHub,
		AuthCacheTTL:        service.DefaultConnectorAuthCacheTTL,
	})
	// Saklar metode butuh daftar akun dan hak tier, sedangkan AccountService butuh
	// saklar untuk menyiapkan bawaan saat pair baru dipantau. Siklus ini diputus
	// dengan pemasangan setter setelah keduanya jadi.
	tierFeatureReader := repository.NewTierFeatureReader(db)
	tierResolver := service.TierResolver(userRepo)

	vpsRepo := repository.NewVPSRepository(db)
	vpsService := service.NewVPSService(service.VPSServiceDeps{
		Repo:             vpsRepo,
		Accounts:         connectorRepo,
		ConnectorRotator: connectorService,
		Features:         vpsFeatureAdapter{tierFn: tierResolver, features: tierFeatureReader},
		Sealer:           sealer,
		Audit:            auditRepo,
		Logger:           logger,
		APIBaseURL:       cfg.EffectiveAPIURL(),
		DownloadsDir:     cfg.ConnectorDownloadsDir,
	})
	vpsHandler := handler.NewVPSHandler(vpsService)
	vpsHandler.SetDownloadsDir(cfg.ConnectorDownloadsDir)
	service.SetConnectorVPSHealthReader(connectorService, vpsService)
	service.SetAccountVPSCleaner(accountService, vpsService)
	service.SetAccountVPSHealthReader(accountService, vpsService)
	backgroundWorkers = append(backgroundWorkers, func(ctx context.Context) {
		vpsService.StartReconciler(ctx)
	})

	strategySwitchService := service.NewStrategySwitchService(accountRepo, accountPairStrategyRepo, pairCatalogService, accountService)
	service.SetStrategySwitchSeeder(accountService, strategySwitchService)
	service.SetConnectorStrategySeeder(connectorService, strategySwitchService)
	service.SetStrategySwitchLimits(strategySwitchService, tierResolver, tierFeatureReader)
	service.WithSignupSubscriber(authService, accountService)

	// Saklar timeframe: pasangan datang dari data sinyal nyata, sedangkan hak
	// auto-eksekusi dibaca dari katalog paket (auto_execute), sumber yang sama
	// dengan pagar eksekusi di Runner.
	timeframeSwitchService := service.NewTimeframeSwitchService(
		accountRepo,
		accountPairStrategyRepo,
		accountPairTimeframeRepo,
		signalRepo,
		accountService,
		tierResolver,
		tierFeatureReader,
	)
	service.SetAccountStrategyLister(accountService, accountPairStrategyRepo)
	service.SetTimeframeAccountPairs(timeframeSwitchService, subscriptionRepo)
	// Jurnal eksekusi memakai pembaca sendiri: kebutuhannya (rentang, agregat,
	// peluang terlewat) tidak dimiliki daftar posisi biasa.
	journalRepo := repository.NewJournalRepository(db)
	signalSnapshotRepo := repository.NewSignalSnapshotRepository(db)
	signalSetupRepo := repository.NewSignalSetupRepository(db)
	notifDismissalRepo := repository.NewNotificationDismissalRepository(db)
	notifDismissalService := service.NewNotificationDismissalService(notifDismissalRepo)
	notifDismissalHandler := handler.NewNotificationDismissalHandler(notifDismissalService)
	service.SetAccountPromoPairReader(accountService, pricingRepo)
	tradingService := service.NewTradingService(userRepo, signalRepo, positionRepo, runnerRepo).
		WithJournal(journalRepo, signalReader{repo: signalRepo}).
		WithTimeframeFilter(accountPairTimeframeRepo, accountRepo).
		WithAccountStates(stateRepo).
		WithSignalSnapshots(signalSnapshotRepo).
		WithSignalSetups(signalSetupRepo).
		WithILA3UnderDev(ila3UnderDevFn).
		WithPromoPairRestriction(pricingRepo).
		WithLaunchAt(settingsService.LaunchAt).
		Build()
	systemService := service.NewSystemService(service.SystemServiceDeps{
		Accounts:  accountRepo,
		States:    stateRepo,
		Engines:   runnerRepo,
		Daily:     runnerRepo,
		Positions: positionRepo,
		Legal:     legalService,
		MaxTrades: cfg.MaxDailyTrades,
	})
	telegramService := service.NewTelegramService(userRepo, onboardingRepo, auditRepo)

	// anonymizer dipakai penghapusan akun pengelola: baris pengguna dianonimkan
	// agar invoice dan dokumen legal yang menunjuknya tetap utuh.
	roleService := service.NewRoleService(roleRepo, userRepo, auditRepo, permCache, repository.NewAdminUserRepository(db))

	discordRepo := repository.NewDiscordRepository(db)
	discordOAuthClient := discord.NewOAuthClient(discord.OAuthConfig{
		ClientID:        cfg.DiscordClientID,
		ClientSecret:    cfg.DiscordClientSecret,
		RedirectURI:     cfg.DiscordRedirectURI,
		GuildID:         cfg.DiscordGuildID,
		BotToken:        cfg.DiscordBotToken,
		ServerInviteURL: cfg.DiscordServerInviteURL,
	}, nil)
	discordRoleSyncSvc := service.NewDiscordRoleSyncService(discordRepo, userRepo, discordOAuthClient)

	// Manajemen pelanggan: seluruh aksinya lewat perekam audit standar.
	adminAudit := service.NewAuditRecorder(auditRepo)
	adminUserService := service.NewAdminUserService(
		repository.NewAdminUserRepository(db),
		service.AdminUserExtras{
			Accounts:     repository.NewAdminAccountRepository(db),
			Positions:    repository.NewAdminPositionRepository(db),
			Legal:        repository.NewAdminLegalRepository(db),
			Notes:        repository.NewAdminNoteRepository(db),
			Insights:     repository.NewAdminUserInsightRepository(db),
			DiscordRoles: discordRoleSyncSvc,
		},
		adminAudit,
		userRepo,
	)
	auditAdminService := service.NewAdminAuditService(repository.NewAuditReader(db), adminAudit)

	fxService := fx.NewClient()
	pricingService := service.NewPricingService(pricingRepo)
	service.SetPricingFX(pricingService, fxService)
	service.SetPricingILA3UnderDev(pricingService, ila3UnderDevFn)
	adminReportService := service.NewAdminReportService(repository.NewReportRepository(db), adminAudit)
	adminSignalService := service.NewAdminSignalService(repository.NewAdminSignalRepository(db), adminAudit)

	// Gerbang mode undangan.
	accessGate := service.NewFlagAccessGate(settingsService)

	systemRepo := repository.NewSystemRepository(db)
	systemOpsService := service.NewSystemOpsService(systemRepo, runnerRepo, settingsService, adminAudit).
		WithPreRegisterCouponReader(pricingRepo).
		WithStatusCache(5 * time.Second)
	adminSystemService := service.NewAdminSystemService(settingsService, settingsRepo, adminAudit)
	if betaStore, ok := userRepo.(service.ILA3BetaUserStore); ok {
		adminSystemService = service.WithILA3BetaStore(adminSystemService, betaStore)
	}

	// Konten: FAQ dan pengumuman diubah tanpa deploy (plans/11 Fase J).
	cmsService := service.NewCMSService(repository.NewCMSRepository(db))

	// Halaman publik: isi bagian, FAQ, dan benefit paket dikelola admin.
	pageService := service.NewPageService(repository.NewPageRepository(db))

	// Alur akun: lupa sandi, verifikasi email, onboarding (plans/17).
	emailRepo := repository.NewEmailRepository(db).WithOnEnqueue(pilihan.emailWake)
	registrationOTPService := service.NewRegistrationOTPService(emailRepo, userRepo)
	authService = service.WithRegistrationOTP(authService, registrationOTPService)
	emailAccountStore := &emailAccountStoreAdapter{
		UserRepository:   userRepo,
		EmailRepository:  emailRepo,
		accountRepo:      accountRepo,
		subscriptionRepo: subscriptionRepo,
	}
	emailAccountService := service.NewEmailAccountService(emailAccountStore, auditRepo, cfg.EffectiveAppURL())
	service.SetEmailAccountBillingHideDaysReader(emailAccountService, settingsService.BillingHideUntilDaysLeft)

	adminAuthService := service.NewAdminAuthService(service.AdminAuthDeps{
		Users:      userRepo,
		Audit:      auditRepo,
		Roles:      roleRepo,
		Perms:      permCache,
		Issuer:     newAdminTokenIssuer(cfg),
		Sessions:   service.NewSessionRecorder(sessionRepo),
		TwoFactor:  twoFactorSvc,
		Challenges: twoFactorRepo,
	})

	// Handlers
	cookies := session.NewConfig(
		cfg.SessionCookieName,
		cfg.CSRFCookieName,
		cfg.CookieSecure,
		cfg.CookieDomain,
	)
	adminCookies := cookies.WithSessionName(cfg.AdminCookieName).WithCSRFName(cfg.AdminCSRFCookieName)

	sessionHandler := handler.NewSessionHandler(sessionService, middleware.CurrentSessionID)
	authHandler := handler.NewAuthHandler(
		authService,
		middleware.NewLoginLimiter(),
		middleware.NewRegisterLimiter(),
		cookies,
		cfg.JWTExpiry,
	).WithSessionRevoker(newTokenIssuer(cfg), sessionRepo)
	// Pendaftaran mandiri ditutup selama mode undangan; handler memeriksa
	// gerbang yang sama dengan billing dan uji coba.
	authHandler.SetAccessGate(accessGate)
	approveHandler := handler.NewApproveHandler(approveService)
	var readyCheck func() error
	if db != nil {
		readyCheck = func() error {
			sqlDB, dbErr := db.DB()
			if dbErr != nil {
				return dbErr
			}
			pingCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			return sqlDB.PingContext(pingCtx)
		}
	}
	healthHandler := handler.NewHealthHandler(cfg.ServiceName, readyCheck)
	accountHandler := handler.NewAccountHandler(accountService)
	connectorHandler := handler.NewConnectorHandler(connectorService, cfg.InternalSecret, cfg.EffectiveAPIURL(), cfg.ConnectorDownloadsDir)
	connectorHandler.SetServersDatPath(vpsService.ServersDatPath())
	pairHandler := handler.NewPairHandler(pairCatalogService, accountService)
	riskHandler := handler.NewRiskHandler(service.NewRiskSimulator(accountService, pairCatalogService, nil))
	strategySwitchHandler := handler.NewStrategySwitchHandler(strategySwitchService)
	timeframeSwitchHandler := handler.NewTimeframeSwitchHandler(timeframeSwitchService)
	tradeManagementStatRepo := repository.NewTradeManagementStatRepository(db)
	tradeManagementPresetService := service.NewTradeManagementPresetService(tradeManagementStatRepo)
	tradeManagementPresetHandler := handler.NewTradeManagementPresetHandler(tradeManagementPresetService)
	adminPairHandler := handler.NewAdminPairHandler(service.NewPairAdminService(pairRepo, auditRepo))
	tradingHandler := handler.NewTradingHandler(tradingService)

	webPushRepo := repository.NewWebPushRepository(db)
	webPushService := service.NewWebPushService(service.WebPushServiceDeps{
		Repo:          webPushRepo,
		Sealer:        sealer,
		EnvPublicKey:  cfg.VAPIDPublicKey,
		EnvPrivateKey: cfg.VAPIDPrivateKey,
		Subject:       cfg.VAPIDSubject,
	})
	webPushHandler := handler.NewWebPushHandler(webPushService)

	// Data candle untuk chart dashboard. Cache pendek disimpan di proses ini
	// agar satu halaman yang terus diperbarui tidak menembak feed untuk setiap
	// permintaan, ditambah hub SSE berbagi-pakai untuk pergerakan lilin live.
	marketProvider := market.NewCompositeProvider()
	marketService := market.NewService(marketProvider, 10*time.Second)
	service.SetConnectorSnapshotter(connectorService, signalSnapshotRepo, runnerRepo.FindSignal, func(ctx context.Context, symbol, feed, timeframe string, limit int) ([]market.Candle, error) {
		candles, _, err := marketService.Candles(ctx, symbol, feed, timeframe, limit)
		return candles, err
	})
	marketStreamHub := market.NewStreamHub(marketProvider, market.StreamHubOptions{
		MaxStreams:     cfg.StreamMaxStreams,
		MaxSubscribers: cfg.StreamMaxSubscribers,
		Cache:          marketService,
	})
	backgroundWorkers = append(backgroundWorkers, func(ctx context.Context) {
		<-ctx.Done()
		marketStreamHub.Close()
		marketProvider.Close()
	})
	marketHandler := handler.NewMarketHandler(marketService, pairRepo).WithStream(marketStreamHub)

	// ILA AI Assistant (Nanobot ILA 2.0 via 9router OpenAI-compatible).
	assistantRepo := repository.NewAssistantRepository(db)
	if db != nil {
		if err := assistantRepo.EnsureSchema(context.Background()); err != nil {
			logger.Warn("gagal memastikan skema asisten AI", "error", err.Error())
		}
	}
	var aiLLM assistant.LLMClient
	if cfg.IsAIConfigured() {
		aiLLM = assistant.NewClient(assistant.ClientConfig{
			Provider:           cfg.AIProvider,
			BaseURL:            cfg.AIBaseURL,
			APIKey:             cfg.AIAPIKey,
			CommandCodeVersion: cfg.AICommandCodeVersion,
			Timeout:            cfg.AITimeout,
		})
	}
	manualJournalService := service.NewManualJournalService(repository.NewManualJournalRepository(db), filepath.Join(cfg.UploadDir, "manual-journal"))
	manualJournalReviewService := service.NewManualJournalReviewService(repository.NewManualJournalReviewRepository(db), manualJournalReviewJournal{manualJournalService}, aiLLM, cfg.IsAIConfigured(), cfg.AIModel)
	manualJournalHandler := handler.NewManualJournalHandler(manualJournalService)
	manualJournalReviewHandler := handler.NewManualJournalReviewHandler(manualJournalReviewService)
	backgroundWorkers = append(backgroundWorkers, func(ctx context.Context) {
		runManualJournalReviews(ctx, manualJournalReviewService.Poll, logger)
	}, func(ctx context.Context) {
		runManualJournalReviews(ctx, manualJournalService.CleanupScreenshots, logger)
	})
	assistantService := service.NewAssistantService(service.AssistantServiceDeps{
		Enabled:      cfg.IsAIConfigured(),
		Model:        cfg.AIModel,
		CompactModel: cfg.AICompactModel,
		Repo:         assistantRepo,
		LLM:          aiLLM,
		Tools: assistant.ToolDeps{
			Signals:         tradingService,
			SignalByID:      assistantSignalReader{signalReader: signalReader{repo: signalRepo}, runner: runnerRepo},
			Journal:         journalRepo,
			Accounts:        accountService,
			WatchTimeframes: accountPairTimeframeRepo,
			Pairs:           pairCatalogService,
			PairMeta:        pairRepo,
			Candles:         marketService,
			CandleCache:     assistant.NewCandleTTLCache(45*time.Second, 128),
			RecapSignals:    discordRepo,
			Quota:           runnerRepo,
			Users:           userRepo,
			LaunchAt:        settingsService.LaunchAt,
			Features:        repository.NewTierFeatureReader(db),
			MaxDailyTrades:  cfg.MaxDailyTrades,
		},
		CompactOpts: assistant.CompactionOptions{
			IdleAfter:   cfg.AICompactIdleAfter,
			MaxMessages: cfg.AICompactMaxMessages,
			MaxChars:    cfg.AICompactMaxChars,
			KeepRecent:  cfg.AIKeepRecentMessages,
		},
		Logger: logger,
	})
	assistantHandler := handler.NewAssistantHandler(assistantService)
	assistantChatLimiter := middleware.RateLimitByUser(middleware.NewRateLimiter(12, time.Minute))
	systemHandler := handler.NewSystemHandler(systemService)
	tgClient := pilihan.tgClient
	if tgClient == nil {
		tgClient = telegram.NewClient(telegram.Config{
			BotToken: cfg.TelegramBotToken,
			Timeout:  cfg.TelegramTimeout,
		}, logger)
	}
	service.SetConnectorUpdateNotifier(connectorService, service.ConnectorUpdateNotifierDeps{
		DownloadsDir: cfg.ConnectorDownloadsDir,
		NotifRepo:    repository.NewNotificationRepository(db),
		Telegram:     tgClient,
		AppURL:       cfg.EffectiveAppURL(),
	})
	telegramHandler := handler.NewTelegramHandler(telegramService, cfg.TelegramBotUsername, cfg.TelegramWebhookSecret, tgClient).
		RequireSecret(cfg.IsProduction()).
		WithMenu(service.NewTelegramMenuServiceWithRadar(journalRepo, runnerRepo, signalRepo, cfg.MaxDailyTrades), approveService, cfg.EffectiveAppURL(), logger)
	adminAuthHandler := handler.NewAdminAuthHandler(
		adminAuthService,
		middleware.NewLoginLimiter(),
		adminCookies,
		cfg.AdminCSRFCookieName,
		cfg.AdminJWTExpiry,
		cfg.AdminIdleTimeout,
	).WithTokenIssuer(newAdminTokenIssuer(cfg)).WithSessionExtender(sessionRepo)
	adminRoleHandler := handler.NewAdminRoleHandler(roleService)
	adminUserHandler := handler.NewAdminUserHandler(adminUserService)
	auditAdminHandler := handler.NewAdminAuditHandler(auditAdminService)
	adminReportHandler := handler.NewAdminReportHandler(adminReportService)
	adminSignalHandler := handler.NewAdminSignalHandler(adminSignalService)
	adminDiscordClient := discord.NewClient(nil).WithBotToken(cfg.DiscordBotToken)
	adminDiscordService := service.NewAdminDiscordService(
		discordRepo,
		pairRepo,
		adminDiscordClient,
		sealer,
		adminAudit,
		marketProvider.FetchCandles,
	)
	if setter, ok := adminDiscordService.(interface {
		SetAIQuotaReader(service.DiscordAIQuotaReader)
	}); ok {
		setter.SetAIQuotaReader(runnerAPI)
	}
	if setter, ok := adminDiscordService.(interface {
		SetRoleSyncer(service.DiscordRoleBulkSyncer)
	}); ok {
		setter.SetRoleSyncer(discordRoleSyncSvc)
	}
	serverMetricSvc := service.NewServerMetricService(repository.NewServerMetricRepository(db))
	adminClientVersionSvc := service.NewAdminClientVersionService(
		repository.NewAdminClientVersionRepository(db),
		cfg.ConnectorDownloadsDir,
	)
	adminBackupSvc := service.NewAdminBackupService(service.AdminBackupDeps{
		BackupDir:        cfg.BackupDir,
		DBDSN:            cfg.DBDSN,
		MasterKeyVersion: cfg.MasterKeyVersion,
		MasterKeysLegacy: cfg.MasterKeysLegacy,
		RestoreUIEnabled: cfg.BackupRestoreUIEnabled,
		MaxUploadMB:      cfg.BackupMaxUploadMB,
		AdminChatID:      cfg.TelegramAdminChatID,
		Users:            userRepo,
		TwoFactor:        twoFactorSvc,
		SystemState:      systemRepo,
		Audit:            adminAudit,
		Telegram:         tgClient,
		Logger:           logger,
	})
	backgroundWorkers = append(backgroundWorkers, func(ctx context.Context) {
		adminBackupSvc.StartSweeper(ctx)
	})
	adminSystemHandler := handler.NewAdminSystemHandler(adminSystemService, systemOpsService, systemOpsService).
		WithDiscord(adminDiscordService).
		WithServerMetrics(serverMetricSvc).
		WithClientVersions(adminClientVersionSvc).
		WithBackup(adminBackupSvc)
	showcaseRepo := repository.NewShowcaseRepository(db)
	showcaseService := service.NewShowcaseService(service.ShowcaseServiceDeps{
		Store:         showcaseRepo,
		Snapshots:     signalSnapshotRepo,
		CandleFetcher: marketProvider.FetchCandles,
		Discord:       discord.NewClient(nil),
		Sealer:        sealer,
		Audit:         adminAudit,
		Logger:        logger,
		DefaultBase:   cfg.EffectiveAppURL(),
	})
	service.SetConnectorShowcaseObserver(connectorService, showcaseService)
	publicShowcaseHandler := handler.NewPublicShowcaseHandler(showcaseService)
	adminShowcaseHandler := handler.NewAdminShowcaseHandler(showcaseService)
	turnstileVerifier := turnstile.NewVerifier(cfg.TurnstileSecretKey)
	publicStatusHandler := handler.NewPublicStatusHandler(systemOpsService)
	publicStatusHandler.SetTurnstileSiteKey(cfg.TurnstileSiteKey)
	// Ringkasan arah sinyal untuk halaman depan. Membaca jadwal pasar dari
	// layanan status yang sama, sehingga buka/tutup pasar dihitung di satu
	// tempat dan tidak pernah berbeda antar halaman.
	publicSignalHandler := handler.NewPublicSignalHandler(
		service.NewPublicSignalService(repository.NewPublicSignalStore(db), systemOpsService),
	)
	socialLinksService := service.NewSocialLinksService(settingsService, settingsRepo, adminAudit)
	discordLinkService := service.NewDiscordLinkService(userRepo, discordOAuthClient, func(ctx context.Context) string {
		return socialLinksService.Get(ctx).Discord
	})
	service.SetDiscordLinkRoleSync(discordLinkService, discordRoleSyncSvc)
	discordLinkHandler := handler.NewDiscordLinkHandler(discordLinkService, cfg.IsProduction())
	service.SetPricingUserReader(pricingService, userRepo)
	service.SetPricingDiscordChecker(pricingService, discordLinkService)
	cmsHandler := handler.NewCMSHandler(cmsService).WithSocialLinks(socialLinksService)
	pageHandler := handler.NewPageHandler(pageService)
	emailAccountHandler := handler.NewEmailAccountHandler(emailAccountService)
	pricingHandler := handler.NewPricingHandler(pricingService)
	// Daftar paket ikut ditutup selama mode undangan.
	pricingHandler.SetAccessGate(accessGate)

	// Gateway pembayaran hybrid: rail fiat (Duitku) & rail crypto (OxaPay).
	// Kunci tidak pernah ditampilkan ke siapa pun (plans/08 §6).
	registry, regErr := payment.NewRegistryFromConfig(cfg)
	if regErr != nil {
		logger.Error("gateway pembayaran tidak dikenal; pembayaran daring dimatikan", "error", regErr.Error())
		registry = &payment.Registry{Fiat: payment.NewManual(), Crypto: payment.NewManual()}
	}
	cryptoProviderName := "off"
	if registry.Crypto != nil {
		cryptoProviderName = registry.Crypto.Name()
	}
	logger.Info("gateway pembayaran", "fiat_provider", registry.Fiat.Name(), "crypto_provider", cryptoProviderName)
	billingRepo := repository.NewBillingStore(db)
	service.SetPricingSubscriptionReader(pricingService, billingRepo)
	billingService := service.NewBillingService(userRepo, billingRepo, pricingService, billingRepo, registry.Fiat, adminAudit, billingRepo)
	service.SetBillingRegistry(billingService, registry)
	service.SetBillingFX(billingService, fxService)
	service.SetBillingBlockSandboxCheckout(billingService, strings.EqualFold(strings.TrimSpace(cfg.AppEnv), "production"))
	service.SetBillingDiscordRoleSync(billingService, discordRoleSyncSvc)
	// Pembayaran ditutup selama mode undangan, memakai gerbang yang sama
	// dengan pendaftaran dan uji coba.
	service.SetBillingAccessGate(billingService, accessGate)
	service.SetBillingVisibilityGate(
		billingService,
		settingsService.BillingHideUntilDaysLeft,
		func(ctx context.Context) bool {
			st, err := systemOpsService.Status(ctx)
			if err != nil || st == nil || st.AccessMode != settings.AccessModeOpen || st.LaunchPromo == nil {
				return false
			}
			return st.LaunchPromo.MaxRedemptions == 0 || st.LaunchPromo.RemainingQuota > 0
		},
	)
	adminBillingService := service.NewAdminBillingService(billingRepo, adminAudit, billingService, registry.Fiat)
	service.SetAdminBillingRegistry(adminBillingService, registry)
	service.SetAdminBillingFX(adminBillingService, fxService)
	adminBillingHandler := handler.NewAdminBillingHandler(adminBillingService)
	billingHandler := handler.NewBillingHandler(billingService)
	preRegisterService := service.NewPreRegisterService(
		settingsService,
		userRepo,
		billingRepo,
		pricingService,
		billingService,
		discordLinkService,
	)
	preRegisterHandler := handler.NewPreRegisterHandler(preRegisterService)
	inviteService := service.NewInviteService(repository.NewInviteRepository(db), authService, adminAudit)
	inviteHandler := handler.NewInviteHandler(inviteService, inviteService)
	smtpEnabled := cfg.SMTPHost != "" && cfg.SMTPFrom != ""
	inviteRequestService := service.NewInviteRequestService(
		repository.NewInviteRequestRepository(db),
		inviteService,
		emailRepo,
		smtpEnabled,
		adminAudit,
		logger,
	)
	inviteRequestHandler := handler.NewInviteRequestHandler(inviteRequestService, inviteRequestService)
	inviteRequestHandler.SetTurnstile(turnstileVerifier)
	bugService := service.NewBugService(repository.NewBugReportRepository(db), cfg.UploadDir, adminAudit)
	bugHandler := handler.NewBugHandler(bugService, bugService)
	// Pendaftaran hanya bisa lewat undangan selama mode invite only; dilindungi
	// limiter kegagalan kode undangan per IP & Cloudflare Turnstile.
	authHandler.SetInviteRegistrar(inviteService)
	authHandler.SetInviteFailLimiter(middleware.NewLoginLimiter(), logger)
	authHandler.SetTurnstile(turnstileVerifier)
	authHandler.SetRegistrationOTP(registrationOTPService)
	legalHandler := handler.NewLegalHandler(legalService)

	// Alamat surel dipakai sebagai label di aplikasi authenticator.
	accountLabel := func(c *gin.Context, userID string) string {
		user, err := userRepo.FindByID(c.Request.Context(), userID)
		if err != nil {
			return ""
		}
		return user.Email
	}
	// Tanpa kunci master, 2FA dinonaktifkan: lebih baik tidak tersedia
	// daripada menyimpan secret tanpa enkripsi.
	var twoFactorHandler *handler.TwoFactorHandler
	if twoFactorSvc != nil {
		twoFactorHandler = handler.NewTwoFactorHandler(twoFactorSvc, accountLabel)
	} else {
		logger.Warn("2FA nonaktif: MASTER_KEY tidak sah atau kosong")
	}

	// Health
	r.GET("/health", healthHandler.Live)
	r.GET("/ready", healthHandler.Ready)

	// Webhook Telegram: diautentikasi rahasia header, bukan sesi user.
	r.POST("/api/v1/telegram/webhook", telegramHandler.Webhook)

	// Dokumen legal publik: boleh dibaca tanpa masuk, karena calon pengguna
	// perlu membacanya sebelum memutuskan mendaftar.
	publicLegal := r.Group("/api/v1/legal")
	publicLegal.Use(middleware.RateLimitByIP(middleware.NewRateLimiter(0, 0)))
	{
		publicLegal.GET("", legalHandler.List)
		publicLegal.GET("/:slug", legalHandler.BySlug)
	}

	// Webhook pembayaran: diautentikasi tanda tangan gateway, bukan sesi.
	// Batas per IP hanya menahan banjir permintaan, bukan pengganti tanda tangan.
	webhook := r.Group("/api/v1/webhook")
	webhook.Use(middleware.RateLimitByIP(middleware.NewRateLimiter(0, 0)))
	{
		webhook.POST("/payment", billingHandler.Webhook)
		webhook.POST("/payment/fiat", billingHandler.WebhookFiat)
		webhook.POST("/payment/crypto", billingHandler.WebhookCrypto)
	}

	// Daftar paket publik: dibaca halaman harga sebelum masuk.
	publicBilling := r.Group("/api/v1/billing")
	publicBilling.Use(middleware.RateLimitByIP(middleware.NewRateLimiter(0, 0)))
	{
		publicBilling.GET("/plans", pricingHandler.Plans)
	}

	// Status publik: dipakai halaman masuk dan dashboard untuk menampilkan
	// mode pemeliharaan tanpa memaksa login.
	publicStatus := r.Group("/api/v1")
	publicStatus.Use(middleware.RateLimitByIP(middleware.NewRateLimiter(0, 0)))
	{
		publicStatus.GET("/status", publicStatusHandler.Status)
		// Halaman depan memakai ringkasan arah sinyal tanpa login. Letaknya di
		// grup yang dibatasi per alamat IP, sama seperti status layanan.
		publicStatus.GET("/signals/preview", publicSignalHandler.Preview)
		// Pemeriksaan tautan undangan: dibatasi ketat per IP agar tidak bisa di-brute-force.
		inviteCheckLimiter := middleware.NewRateLimiter(10, 15*time.Minute)
		publicStatus.GET("/invites/:code", middleware.RateLimitByIP(inviteCheckLimiter), inviteHandler.Periksa)
		// Pengajuan akses selama invite-only: dibatasi ketat per IP agar bebas spam & brute-force.
		inviteReqLimiter := middleware.NewRateLimiter(3, 15*time.Minute)
		publicStatus.POST("/invite-requests", middleware.RateLimitByIP(inviteReqLimiter), inviteRequestHandler.Submit)
		// Redirect callback OAuth2 Discord ke rute SPA di origin yang sama.
		discordLinkHandler.RegisterPublic(publicStatus)
		cmsHandler.PublicRegister(publicStatus.Group(""))
		pageHandler.PublicRegister(publicStatus.Group(""))
	}

	// Live Showcase publik (read-only, dibatasi rate-limit IP ketat + cache 20 detik).
	publicShowcase := r.Group("/api/v1/public")
	publicShowcase.Use(middleware.RateLimitByIP(middleware.NewRateLimiter(60, time.Minute)))
	{
		publicShowcaseHandler.RegisterPublic(publicShowcase)
	}

	// Jalur internal dari Runner untuk membangunkan koneksi konektor lokal & kirim alert native.
	r.POST("/internal/connector/notify", connectorHandler.InternalNotify)
	r.POST("/internal/connector/alert", connectorHandler.InternalAlert)

	// Manifest versi tetap publik agar auto-updater bisa mengecek versi terbaru,
	// sedangkan unduhan binary (.ex5/.exe/.apk) wajib autentikasi (sesi user atau
	// token konektor) serta lolos gate FeatureLocalConnector (Ultimate/Pioneer).
	connManifestLimiter := middleware.NewRateLimiter(180, time.Minute)
	connDownloadsLimiter := middleware.NewRateLimiter(30, time.Minute)
	userSessionAuth := middleware.Auth(newTokenIssuer(cfg), cfg.SessionCookieName, userRepo)
	r.GET("/api/v1/connectors/latest", middleware.RateLimitByIP(connManifestLimiter), connectorHandler.LatestManifest)
	r.GET("/api/v1/connectors/downloads/:artifact",
		middleware.RateLimitByIP(connDownloadsLimiter),
		connectorHandler.DownloadAuthMiddleware(userSessionAuth),
		connectorHandler.DownloadArtifact,
	)

	// Protokol Local Connector (MT5 EA, Desktop Windows, Android APK).
	// Diautentikasi lewat Bearer token konektor (SHA-256), bukan cookie sesi.
	connAPI := r.Group("/api/v1/connector")
	connAPI.Use(connectorHandler.AuthMiddleware())
	{
		connAPI.POST("/heartbeat", connectorHandler.Heartbeat)
		connAPI.GET("/poll", connectorHandler.Poll)
		connAPI.GET("/ws", connectorHandler.WS)
		connAPI.POST("/commands/:id/ack", connectorHandler.AckCommand)
		connAPI.POST("/commands/:id/report", connectorHandler.ReportCommand)
		connAPI.POST("/events", connectorHandler.IngestEvent)
		connAPI.POST("/positions/sync", connectorHandler.SyncPositions)
		connAPI.POST("/fcm-token", connectorHandler.UpdateFCMToken)
	}

	// Protokol Agen Managed VPS MT5 (outbound-only dari node VPS MT5).
	// Diautentikasi lewat SHA-256 token node + validasi allowed_ip + rate limit IP.
	vpsAgentLimiter := middleware.NewRateLimiter(120, time.Minute)
	vpsAgentAPI := r.Group("/api/v1/vps-agent")
	vpsAgentAPI.Use(middleware.RateLimitByIP(vpsAgentLimiter))
	vpsAgentAPI.Use(vpsHandler.AgentAuthMiddleware())
	{
		vpsAgentAPI.POST("/heartbeat", vpsHandler.AgentHeartbeat)
		vpsAgentAPI.GET("/jobs/poll", vpsHandler.AgentPollJob)
		vpsAgentAPI.POST("/jobs/:id/report", vpsHandler.AgentReportJob)
		vpsAgentAPI.GET("/servers.dat", vpsHandler.AgentDownloadServersDat)
		vpsAgentAPI.GET("/ea/mt5", vpsHandler.AgentDownloadMT5EA)
	}

	// API v1
	auth := r.Group("/api/v1/auth")
	{
		loginIPLimiter := middleware.NewRateLimiter(20, time.Minute)
		twoFactorLimiter := middleware.NewRateLimiter(10, time.Minute)
		otpRequestLimiter := middleware.NewRateLimiter(5, time.Minute)
		otpVerifyLimiter := middleware.NewRateLimiter(15, time.Minute)
		auth.POST("/register/otp/request", middleware.RateLimitByIP(otpRequestLimiter), authHandler.RequestRegisterOTP)
		auth.POST("/register/otp/verify", middleware.RateLimitByIP(otpVerifyLimiter), authHandler.VerifyRegisterOTP)
		auth.POST("/register", authHandler.Register)
		auth.POST("/login", middleware.RateLimitByIP(loginIPLimiter), authHandler.Login)
		auth.POST("/verify-2fa", middleware.RateLimitByIP(twoFactorLimiter), authHandler.VerifyTwoFactor)
		// Logout hanya menghapus cookie; aman tanpa sesi.
		auth.POST("/logout", authHandler.Logout)
		auth.GET("/csrf", authHandler.CSRF)
		// Lupa sandi & verifikasi email: dibatasi per IP karena tanpa sesi.
		//
		// Batasnya sengaja jauh lebih ketat daripada grup publik lain: tiap
		// permintaan memicu pengiriman surel, sehingga banjir permintaan bukan
		// hanya membebani server tapi juga mengirim surel massal ke alamat
		// yang tidak pernah meminta. Tiga permintaan per menit cukup untuk
		// pengguna yang salah ketik, tapi menutup penyalahgunaan.
		emailAccountLimiter := middleware.NewRateLimiter(emailAccountMaxPerMinute, time.Minute)
		emailAccountHandler.RegisterPublic(auth, middleware.RateLimitByIP(emailAccountLimiter))
	}

	me := r.Group("/api/v1")
	me.Use(userSessionAuth)

	// Unduhan lampiran laporan bug menerima DUA jenis sesi: pemilik laporan
	// (cookie pengguna) dan admin yang men-triage (cookie admin). Middleware
	// user menolak sesi admin, jadi grup ini mencoba keduanya. Wewenang tetap
	// diperiksa service: pemilik laporan sendiri atau admin.
	dual := r.Group("/api/v1")
	dual.Use(middleware.SesiPenggunaAtauAdmin(newTokenIssuer(cfg), newAdminTokenIssuer(cfg), cfg.SessionCookieName, cfg.AdminCookieName, userRepo))
	dual.Use(middleware.RateLimitByUser(middleware.NewRateLimiter(0, 0)))
	{
		bugHandler.RegisterAttachment(dual)
	}
	// Batas per akun mencegah satu klien yang rusak menghabiskan memori.
	me.Use(middleware.RateLimitByUser(middleware.NewRateLimiter(0, 0)))
	// Cookie HttpOnly menahan pencurian token lewat XSS, tetapi permintaan
	// lintas situs tetap bisa ikut membawa cookie; CSRF menutup celah itu.
	me.Use(middleware.RequireCSRF(cfg.CSRFCookieName))
	{
		me.GET("/me", authHandler.Profile)
		me.PATCH("/me/profile", authHandler.UpdateProfile)
		// Ganti password & cabut seluruh sesi (plans/23 §6).
		me.POST("/me/password", authHandler.ChangePassword)
		me.POST("/me/logout-all", authHandler.LogoutAll)
		// Tampilan peringatan diam; batas sesi di server tidak berubah.
		me.PATCH("/me/idle-warning", authHandler.SetIdleWarning)

		// Perangkat yang sedang masuk & pencabutan per sesi.
		me.GET("/me/sessions", sessionHandler.List)
		me.DELETE("/me/sessions", sessionHandler.RevokeOthers)
		me.DELETE("/me/sessions/:id", sessionHandler.Revoke)
		// Verifikasi email, tautan Discord, Pre-Register, dokumen legal, dan 2FA
		// tetap terbuka selama fase Pre-Register.
		discordLinkHandler.RegisterUser(me)
		emailAccountHandler.RegisterUser(me)
		billingCheckoutLimiter := middleware.RateLimitByUser(middleware.NewRateLimiter(5, time.Minute))
		me.GET("/pre-register/status", preRegisterHandler.Status)
		me.POST("/pre-register/claim", billingCheckoutLimiter, preRegisterHandler.Claim)
		me.GET("/me/legal", legalHandler.Me)
		me.POST("/me/legal/:slug/accept", legalHandler.Accept)
		if twoFactorHandler != nil {
			me.GET("/2fa", twoFactorHandler.Status)
			me.POST("/2fa/setup", twoFactorHandler.Setup)
			me.POST("/2fa/activate", twoFactorHandler.Activate)
			me.POST("/2fa/disable", twoFactorHandler.Disable)
			me.POST("/2fa/recovery-codes", twoFactorHandler.Regenerate)
		}

		// Endpoint dashboard, trading, akun broker, billing reguler, dan ILA AI
		// ditahan di server selama mode pre_register (kecuali admin/superadmin/pioneer).
		launched := me.Group("")
		launched.Use(middleware.RequireLaunchedOrBypass(settingsService))
		{
			// Sinkronisasi status baca/tutup notifikasi eksekusi posisi lintas perangkat.
			launched.GET("/me/notifications/dismissed", notifDismissalHandler.ListDismissed)
			launched.POST("/me/notifications/dismiss", notifDismissalHandler.Dismiss)
			// Konfirmasi entry: token dari deep-link Telegram, wajib sesi login.
			launched.GET("/approve/:token", approveHandler.Preview)
			launched.POST("/approve/:token/confirm", approveHandler.Confirm)
			launched.POST("/approve/:token/decline", approveHandler.Decline)
			// Token untuk tombol eksekusi di dashboard. Rute statis ini didaftarkan
			// sesudah rute token agar tidak tertukar dengan /approve/:token.
			launched.POST("/approve/signals/:signalID", approveHandler.Issue)

			// Akun broker: kredensial masuk terenkripsi, tidak pernah keluar lagi.
			launched.GET("/accounts", accountHandler.List)
			launched.POST("/accounts", accountHandler.Create)
			launched.PATCH("/accounts/:id", accountHandler.Update)
			launched.DELETE("/accounts/:id", accountHandler.Delete)
			launched.GET("/accounts/ctrader/auth-url", accountHandler.CTraderAuthURL)
			launched.POST("/accounts/ctrader/callback", accountHandler.CTraderCallback)
			launched.GET("/accounts/crypto-config", accountHandler.CryptoConfig)
			launched.POST("/accounts/mt5", connectorHandler.CreateMT5)
			launched.POST("/accounts/:id/connector/token", connectorHandler.RotateToken)
			launched.POST("/accounts/:id/connector/bootstrap", connectorHandler.Bootstrap)
			launched.DELETE("/accounts/:id/connector/session", connectorHandler.DisconnectSession)
			launched.PATCH("/accounts/:id/execution-mode", connectorHandler.UpdateExecutionMode)
			launched.GET("/accounts/:id/connector/health", connectorHandler.GetHealth)
			launched.GET("/accounts/:id/connector/mt5-set", connectorHandler.DownloadMT5Set)
			launched.GET("/connectors/downloads", connectorHandler.ListDownloads)

			// Managed VPS MT5 (slot on-demand terisolasi).
			launched.GET("/vps/servers", vpsHandler.ListBrokerServers)
			launched.GET("/vps/quota", vpsHandler.UserQuota)
			launched.POST("/accounts/:id/vps/provision", vpsHandler.ProvisionSlot)
			launched.PATCH("/accounts/:id/vps/credentials", vpsHandler.UpdateCredentials)
			launched.POST("/accounts/:id/vps/restart", vpsHandler.RestartUserSlot)
			launched.DELETE("/accounts/:id/vps", vpsHandler.DestroyUserSlot)

			// Langganan simbol dan pilihan strategi.
			launched.GET("/subscriptions", accountHandler.ListSubscriptions)
			launched.POST("/subscriptions", accountHandler.Subscribe)
			launched.DELETE("/subscriptions/:id", accountHandler.Unsubscribe)
			launched.GET("/strategies", accountHandler.Strategies)

			// Katalog pair & checklist per akun. Simbol hanya dipilih dari katalog
			// yang dikelola admin, tidak pernah diketik bebas oleh user.
			pairHandler.Register(launched)

			// Simulasi risiko: satu tempat hitungan lot untuk pratinjau dashboard.
			riskHandler.Register(launched)

			// Saklar metode per akun × pair. Pair pantauan global; metode dipilih
			// per akun lewat saklar ini.
			strategySwitchHandler.Register(launched)

			// Saklar pasangan timeframe per akun × pair.
			timeframeSwitchHandler.Register(launched)
			// Rekomendasi setelan Trade Management komunitas.
			tradeManagementPresetHandler.Register(launched)

			manualJournalHandler.Register(launched)
			manualJournalReviewHandler.Register(launched)

			// Notifikasi Web Push (VAPID + aes128gcm) per perangkat.
			webPushHandler.Register(launched)

			// Penghubungan Telegram.
			launched.POST("/telegram/link", telegramHandler.CreateLink)
			launched.DELETE("/telegram/link", telegramHandler.Disconnect)

			// Billing reguler & lapor bug.
			bugHandler.RegisterUser(launched)
			billingQuoteLimiter := middleware.RateLimitByUser(middleware.NewRateLimiter(20, time.Minute))
			billingHandler.RegisterUser(launched, billingCheckoutLimiter)
			launched.GET("/billing/me/plans", pricingHandler.AuthPlans)
			launched.GET("/billing/quote", billingQuoteLimiter, pricingHandler.Quote)

			// Status pasar, engine, broker, dan kuota harian.
			launched.GET("/system/status", systemHandler.Status)

			// Riwayat untuk dashboard.
			launched.GET("/signals", tradingHandler.Signals)
			launched.GET("/signals/:id", tradingHandler.SignalDetail)
			launched.GET("/signals/:id/candle-snapshot", tradingHandler.SignalCandleSnapshot)
			launched.GET("/positions", tradingHandler.Positions)
			launched.GET("/positions/export", tradingHandler.ExportPositions)
			launched.GET("/journal", tradingHandler.Journal)
			launched.GET("/journal/positions/:id", tradingHandler.JournalPositionDetail)
			launched.GET("/journal/skipped/:signalId", tradingHandler.JournalSkippedDetail)

			// Candle untuk chart radar sinyal dan peninjau posisi. Feed mengikuti
			// pair yang dipilih admin agar selaras dengan evaluasi engine.
			launched.GET("/market/candles", marketHandler.Candles)
			launched.GET("/market/candles/stream", marketHandler.StreamCandles)

			// ILA AI Assistant (Nanobot ILA 2.0).
			assistantHandler.Register(launched, assistantChatLimiter)

			// Generator tautan undangan khusus pengguna yang diberi izin oleh admin.
			userInviteCreateLimiter := middleware.RateLimitByUser(middleware.NewRateLimiter(20, time.Hour))
			inviteHandler.RegisterUser(launched, userInviteCreateLimiter)
		}
	}

	registerAdmin(r, cfg, logger, userRepo, permCache, adminAuthHandler, adminRoleHandler, twoFactorHandler, legalHandler, adminUserHandler, auditAdminHandler, adminBillingHandler, adminReportHandler, adminSystemHandler, adminShowcaseHandler, cmsHandler, pageHandler, adminPairHandler, adminSignalHandler, inviteHandler, inviteRequestHandler, bugHandler, vpsHandler)

	// Tidak ada endpoint admin tanpa izin: bila ada yang lupa dideklarasikan,
	// proses berhenti sebelum menerima permintaan (plans/04 §5.2).
	if missing := middleware.UndeclaredAdminRoutes(r.Routes()); len(missing) > 0 {
		panic(fmt.Sprintf("route admin tanpa permission: %v", missing))
	}

	if pilihan.latar != nil {
		pilihan.latar(backgroundWorkers)
	}

	return r
}

// envFlag menjadi nilai bawaan flag ketika belum ada override di database.
//
// Implementasinya sengaja tidak lagi ditulis di sini: backend-api dan Runner
// wajib membaca sumber yang sama, karena salinan terpisah pernah menyimpang dan
// membuat panel admin menampilkan angka berbeda dari yang dipakai Runner.
func envFlag(cfg *config.Config, key string) string {
	return settings.EnvFromConfig(cfg)(key)
}

// registerAdmin memasang pintu admin: login, sesi, lalu route ber-permission.
//
// Setiap route admin mendeklarasikan izinnya tepat di barisnya sehingga tidak
// ada endpoint admin tanpa kewenangan karena lupa (plans/04 §5.2).
func registerAdmin(
	r *gin.Engine,
	cfg *config.Config,
	logger *slog.Logger,
	reader authstate.Reader,
	permCache *authz.Service,
	authHandler *handler.AdminAuthHandler,
	roleHandler *handler.AdminRoleHandler,
	twoFactorHandler *handler.TwoFactorHandler,
	legalHandler *handler.LegalHandler,
	userHandler *handler.AdminUserHandler,
	auditHandler *handler.AdminAuditHandler,
	billingHandler *handler.AdminBillingHandler,
	reportHandler *handler.AdminReportHandler,
	systemHandler *handler.AdminSystemHandler,
	showcaseHandler *handler.AdminShowcaseHandler,
	cmsHandler *handler.CMSHandler,
	pageHandler *handler.PageHandler,
	adminPairHandler *handler.AdminPairHandler,
	adminSignalHandler *handler.AdminSignalHandler,
	inviteHandler *handler.InviteHandler,
	inviteRequestHandler *handler.InviteRequestHandler,
	bugHandler *handler.BugHandler,
	vpsHandler *handler.VPSHandler,
) {
	issuer := newAdminTokenIssuer(cfg)

	// Autentikasi: tidak membawa sesi admin yang sudah ada. Batas per IP
	// menahan tebakan password dan kode 2FA dari satu sumber.
	login := r.Group(adminPrefix + "/auth")
	login.Use(middleware.RateLimitByIP(middleware.NewRateLimiter(0, 0)))
	adminAuthStrict := middleware.RateLimitByIP(middleware.NewRateLimiter(10, time.Minute))
	{
		login.POST("/login", adminAuthStrict, authHandler.Login)
		login.POST("/verify-2fa", adminAuthStrict, authHandler.VerifyTwoFactor)
		login.POST("/logout", authHandler.Logout)
		login.GET("/csrf", authHandler.CSRF)
	}

	admin := r.Group(adminPrefix)
	admin.Use(middleware.AdminScope(issuer, cfg.AdminCookieName, reader))
	admin.Use(middleware.RateLimitByUser(middleware.NewRateLimiter(0, 0)))
	admin.Use(middleware.RequireCSRF(cfg.AdminCSRFCookieName))

	// Profil sesi sendiri: cukup lolos pintu admin, tanpa permission.
	// Ditandai "-" karena hanya butuh sesi admin, bukan permission tertentu.
	middleware.RegisterAdminRoute(http.MethodGet, adminPrefix+"/auth/me", "-")
	admin.GET("/auth/me", authHandler.Profile)

	// Heartbeat memperpanjang cookie selama sesi masih sah. Dipanggil panel
	// admin berkala saat pengguna benar-benar berinteraksi (plans/23 §3).
	middleware.RegisterAdminRoute(http.MethodPost, adminPrefix+"/auth/heartbeat", "-")
	admin.POST("/auth/heartbeat", authHandler.Heartbeat)

	// guard mencatat izin sebuah route lalu mengembalikan penjaganya. Path
	// lengkap dibentuk dari awalan grup agar deklarasi tidak bisa meleset.
	guard := func(method, path, permission string) gin.HandlerFunc {
		middleware.RegisterAdminRoute(method, adminPrefix+path, permission)
		return middleware.RequirePermission(permCache, permission)
	}

	// Tata kelola: lihat role dan katalog permission.
	//
	// Handler wajib disertakan SETELAH guard. Tanpa itu, guard menjadi handler
	// terakhir dan Gin membalas 200 dengan body kosong — panel menerjemahkannya
	// sebagai "Balasan server tidak dapat dibaca".
	admin.GET("/roles", guard(http.MethodGet, "/roles", authz.RoleView), roleHandler.List)
	admin.GET("/roles/:id", guard(http.MethodGet, "/roles/:id", authz.RoleView), roleHandler.Detail)
	admin.GET("/permissions", guard(http.MethodGet, "/permissions", authz.RoleView), roleHandler.Permissions)

	// 2FA admin: opsional sebagai tambahan proteksi di atas kata sandi.
	// Cukup sesi admin — mengatur faktor milik sendiri bukan kewenangan orang
	// lain, jadi tidak butuh permission.
	if twoFactorHandler != nil {
		middleware.RegisterAdminRoute(http.MethodGet, adminPrefix+"/2fa", "-")
		middleware.RegisterAdminRoute(http.MethodPost, adminPrefix+"/2fa/setup", "-")
		middleware.RegisterAdminRoute(http.MethodPost, adminPrefix+"/2fa/activate", "-")
		middleware.RegisterAdminRoute(http.MethodPost, adminPrefix+"/2fa/disable", "-")
		middleware.RegisterAdminRoute(http.MethodPost, adminPrefix+"/2fa/recovery-codes", "-")

		admin.GET("/2fa", twoFactorHandler.Status)
		admin.POST("/2fa/setup", twoFactorHandler.Setup)
		admin.POST("/2fa/activate", twoFactorHandler.Activate)
		admin.POST("/2fa/disable", twoFactorHandler.Disable)
		admin.POST("/2fa/recovery-codes", twoFactorHandler.Regenerate)
	}

	// Konten: dokumen legal berversi. Dokumen terbit tidak pernah diubah;
	// perubahan berarti versi baru (plans/09 §2.1).
	admin.GET("/legal", guard(http.MethodGet, "/legal", authz.CMSView), legalHandler.AdminList)
	admin.POST("/legal", guard(http.MethodPost, "/legal", authz.CMSEdit), legalHandler.AdminCreate)
	admin.PATCH("/legal/:id", guard(http.MethodPatch, "/legal/:id", authz.CMSEdit), legalHandler.AdminUpdate)
	admin.POST("/legal/:id/publish", guard(http.MethodPost, "/legal/:id/publish", authz.CMSPublish), legalHandler.AdminPublish)

	// Tata kelola: ubah role dan penugasannya. Buat dan hapus dipisah dari
	// RoleEdit agar pemberi izin bisa membatasi dampak tanpa mencabut
	// kemampuan menyunting permission.
	admin.POST("/roles", guard(http.MethodPost, "/roles", authz.RoleCreate), roleHandler.Create)
	admin.PATCH("/roles/:id", guard(http.MethodPatch, "/roles/:id", authz.RoleEdit), roleHandler.Update)
	admin.DELETE("/roles/:id", guard(http.MethodDelete, "/roles/:id", authz.RoleDelete), roleHandler.Delete)
	admin.PATCH("/users/:id/role", guard(http.MethodPatch, "/users/:id/role", authz.RoleEdit), roleHandler.Assign)
	// Akun pengelola baru. Dijaga role.edit karena pembuatan akun pengelola pada
	// dasarnya adalah penugasan role; service tetap menolak role yang memuat
	// kewenangan di luar milik pelaku.
	admin.POST("/admins", guard(http.MethodPost, "/admins", authz.RoleEdit), roleHandler.CreateAdmin)
	// Penghapusan akun pengelola dijaga role.delete karena dampaknya setara
	// menghapus kewenangan: akun tidak bisa lagi masuk dan barisnya
	// dianonimkan. Akun superadmin utama berpenanda is_protected tetap
	// ditolak service. Larangan hapus akun sendiri juga dipegang service.
	admin.DELETE("/admins/:id", guard(http.MethodDelete, "/admins/:id", authz.RoleDelete), roleHandler.DeleteAdmin)

	// Pelanggan: daftar, profil, dan aksi berlapis.
	// Kredensial broker tidak punya endpoint di sini, dan itu disengaja.
	inviteHandler.Register(admin.Group(""), guard)
	inviteRequestHandler.Register(admin.Group(""), guard)
	bugHandler.Register(admin.Group(""), guard)
	userHandler.Register(admin.Group(""), guard)
	auditHandler.Register(admin.Group(""), guard)
	billingHandler.Register(admin.Group(""), guard)
	reportHandler.Register(admin.Group(""), guard)
	systemHandler.Register(admin.Group(""), guard)
	cmsHandler.Register(admin.Group(""), guard)
	adminPairHandler.Register(admin.Group(""), guard)

	// Sinyal lintas pengguna: baca tingkat lanjut untuk operasional.
	adminSignalHandler.Register(admin.Group(""), guard)
	pageHandler.Register(admin.Group(""), guard)
	if vpsHandler != nil {
		vpsHandler.RegisterAdmin(admin.Group(""), guard)
	}
	if showcaseHandler != nil {
		showcaseHandler.Register(admin.Group(""), guard)
	}
	logger.Info("pintu admin siap", "base", "/api/v1/admin")
}

// emailAccountStoreAdapter menggabungkan repository yang dibutuhkan alur akun
// tanpa bentrok nama method FindByID antara UserRepository dan BrokerAccountRepository.
type emailAccountStoreAdapter struct {
	repository.UserRepository
	*repository.EmailRepository
	accountRepo      repository.BrokerAccountRepository
	subscriptionRepo repository.SubscriptionRepository
}

func (a *emailAccountStoreAdapter) ListByUser(ctx context.Context, userID string) ([]model.BrokerAccount, error) {
	return a.accountRepo.ListByUser(ctx, userID)
}

func (a *emailAccountStoreAdapter) ListActiveByUser(ctx context.Context, userID string) ([]model.Subscription, error) {
	return a.subscriptionRepo.ListActiveByUser(ctx, userID)
}

type vpsFeatureAdapter struct {
	tierFn   func(ctx context.Context, userID string) (string, error)
	features service.TierFeatureReader
}

func (a vpsFeatureAdapter) EffectiveTier(ctx context.Context, userID string) (string, error) {
	return a.tierFn(ctx, userID)
}

func (a vpsFeatureAdapter) Feature(ctx context.Context, planCode, featureKey, fallback string) string {
	return a.features.Feature(ctx, planCode, featureKey, fallback)
}
