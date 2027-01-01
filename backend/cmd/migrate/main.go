package main

import (
	"context"
	"flag"
	"log/slog"
	"os"
	"time"

	"github.com/joho/godotenv"

	"ila/backend/internal/authz"
	"ila/backend/internal/config"
	"ila/backend/internal/legal"
	"ila/backend/internal/model"
	"ila/backend/internal/pagecontent"
	"ila/backend/internal/repository"
)

// main menjalankan migrasi tabel dari struct model.
// Dipakai saat pengembangan dan saat penyiapan awal; produksi tetap disarankan
// memakai migrasi SQL yang eksplisit.
func main() {
	syncFiveTier := flag.Bool("sync-plans", false, "Selaraskan katalog 5 tier (harga, fitur, guard, is_public) ke database")
	promotePioneer := flag.Bool("promote-pioneer", false, "Pindahkan seluruh pengguna non-admin aktif eksisting ke tier pioneer")
	refreshPublicCopy := flag.Bool("refresh-public-copy", false, "Perbarui halaman publik & legal v1 bawaan sistem yang belum disunting admin")
	flag.Parse()

	_ = godotenv.Load()

	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))

	cfg, err := config.Load("migrate")
	if err != nil {
		logger.Error("konfigurasi tidak sah", "error", err.Error())
		os.Exit(1)
	}

	ctx := context.Background()

	db, err := config.NewDatabase(ctx, cfg)
	if err != nil {
		logger.Error("database tidak siap", "error", err.Error())
		os.Exit(1)
	}

	models := []any{
		&model.User{},
		&model.BrokerAccount{},
		&model.Credential{},
		&model.Subscription{},
		&model.Signal{},
		&model.SignalSetupILA2{},
		&model.SignalSetupILA3{},
		&model.SignalCandleSnapshot{},
		&model.Position{},
		&model.AuditLog{},
		&model.ApprovalToken{},
		&model.OnboardingToken{},
		&model.NotificationLog{},
		&model.TelegramMessage{},
		&model.UserSignal{},
		&model.SignalEvent{},
		&model.ExecutionRecord{},
		&model.AccountExecutionLock{},
		&model.BrokerAccountState{},
		&model.DailySummary{},
		&model.AccountDailySummary{},
		&model.EngineState{},
		&model.Session{},
		&model.Role{},
		&model.Permission{},
		&model.RolePermission{},
		&model.TwoFactor{},
		&model.RecoveryCode{},
		&model.TwoFactorChallenge{},
		&model.LegalDocument{},
		&model.LegalAcceptance{},
		&model.UserAdminNote{},
		&model.Plan{},
		&model.PlanFeature{},
		&model.PriceOverride{},
		&model.PricingGuard{},
		&model.Coupon{},
		&model.CouponRedemption{},
		&model.CreditBalance{},
		&model.CreditTransaction{},
		&model.CreditCode{},
		&model.CreditRedemption{},
		&model.SubscriptionRecord{},
		&model.Invoice{},
		&model.Payment{},
		&model.Refund{},
		&model.SystemSetting{},
		&model.SystemState{},
		&model.SupportNote{},
		&model.Faq{},
		&model.Announcement{},
		&model.Page{},
		&model.PageSection{},
		&model.PageItem{},
		&model.InviteCode{}, &model.InviteRedemption{}, &model.InviteRequest{},
		&model.BugReport{}, &model.BugReportAttachment{},
		&model.EmailOutbox{},
		&model.EmailToken{},
		&model.RegistrationOTP{},
		&model.PairCategory{},
		&model.PairGroup{},
		&model.TradingPair{},
		&model.AccountPairStrategy{},
		&model.AccountPairTimeframe{},
		&model.WebPushVAPID{}, &model.WebPushSubscription{},
		&model.AISession{}, &model.AIMessage{}, &model.AIUserMemory{}, &model.AIQuota{}, &model.AIQuotaWindow{},
		&model.ManualJournalAccount{}, &model.ManualJournalCapital{}, &model.ManualJournalEntry{},
		&model.ManualJournalScreenshot{}, &model.ManualJournalImportToken{},
		&model.ManualJournalReview{}, &model.ManualJournalReviewSetting{},
		&model.ConnectorSession{}, &model.ConnectorCommand{}, &model.ConnectorEventLog{},
		&model.DiscordBroadcast{},
		&model.DiscordRecapLog{},
		&model.TradeManagementStat{},
		&model.UserNotificationDismissal{},
		&model.ServerMetric{},
		&model.VPSNode{},
		&model.VPSSlot{},
		&model.VPSJob{},
		&model.VPSBrokerServer{},
		&model.PublicShowcase{},
		&model.ShowcaseDiscordPost{},
	}

	// Siapkan skema multi-server sebelum AutoMigrate membuat indeks komposit
	// (symbol, feed_source), agar indeks unik lama (symbol saja) dicabut dulu
	// tanpa merusak data pair atau langganan eksisting.
	if err := repository.PrepareMultiServerPairSchema(ctx, db); err != nil {
		logger.Error("persiapan skema multi-server pair gagal", "error", err.Error())
		os.Exit(1)
	}

	if err := config.AutoMigrate(ctx, db, models...); err != nil {
		logger.Error("migrasi gagal", "error", err.Error())
		os.Exit(1)
	}

	if err := repository.EnsureConnectorPerformanceIndexes(ctx, db); err != nil {
		logger.Error("pembuatan indeks performa konektor gagal", "error", err.Error())
		os.Exit(1)
	}

	// Longgarkan kolom legacy *_idr (DEFAULT 0) dan selaraskan harga paket awal ke USD cents.
	if err := repository.MigrateBillingToUSD(ctx, db); err != nil {
		logger.Error("migrasi billing ke USD gagal", "error", err.Error())
		os.Exit(1)
	}

	// Katalog permission dan role bawaan diselaraskan setiap migrasi agar
	// permission baru di kode ikut masuk tanpa langkah manual (plans/04 §3).
	roles := repository.NewRoleRepository(db)
	if err := roles.SyncCatalog(ctx, authz.Catalog); err != nil {
		logger.Error("katalog permission gagal diselaraskan", "error", err.Error())
		os.Exit(1)
	}
	if err := roles.SeedDefaultRoles(ctx, authz.DefaultRoles()); err != nil {
		logger.Error("role bawaan gagal disiapkan", "error", err.Error())
		os.Exit(1)
	}

	// Satu akun superadmin ditandai sebagai akun utama yang tidak bisa dihapus.
	// Dijalankan setelah role bawaan siap agar pencarian menurut kode role
	// selalu menemukan hasil. Aman dijalankan berulang: tanda hanya dipasang
	// sekali dan tidak pernah berpindah ke akun lain.
	superadminDikunci, err := repository.ProtectPrimarySuperadmin(ctx, db)
	if err != nil {
		logger.Error("gagal menandai superadmin utama", "error", err.Error())
		os.Exit(1)
	}

	// Paket, fitur, dan batas bawah harga diisi sekali; nilai yang sudah
	// disesuaikan admin tidak ditimpa (plans/12 §9.2).
	if err := repository.SeedPlans(ctx, db); err != nil {
		logger.Error("paket bawaan gagal disiapkan", "error", err.Error())
		os.Exit(1)
	}
	if *syncFiveTier {
		if err := repository.SyncFiveTierPlans(ctx, db); err != nil {
			logger.Error("penyelarasan paket 5 tier gagal", "error", err.Error())
			os.Exit(1)
		}
		logger.Info("katalog 5 tier berhasil diselaraskan")
	}
	var pioneerPromoted int64
	if *promotePioneer {
		pioneerPromoted, err = repository.PromoteActiveUsersToPioneer(ctx, db)
		if err != nil {
			logger.Error("migrasi pengguna ke pioneer gagal", "error", err.Error())
			os.Exit(1)
		}
		logger.Info("migrasi pengguna aktif ke pioneer selesai", "jumlah", pioneerPromoted)
	}

	// Katalog pair awal & multi-server diisi secara aditif; perubahan admin tidak tertimpa.
	pairsSeeded, err := repository.SeedPairs(ctx, db, time.Now().UTC())
	if err != nil {
		logger.Error("katalog pair awal gagal disiapkan", "error", err.Error())
		os.Exit(1)
	}

	subsBackfilled, err := repository.BackfillSubscriptionFeedSource(ctx, db)
	if err != nil {
		logger.Error("backfill feed_source langganan gagal", "error", err.Error())
		os.Exit(1)
	}
	if subsBackfilled > 0 {
		logger.Info("backfill feed_source langganan selesai", "jumlah", subsBackfilled)
	}

	setupILA2Count, setupILA3Count, err := repository.BackfillSignalSetups(ctx, db)
	if err != nil {
		logger.Error("backfill data setup sinyal gagal", "error", err.Error())
		os.Exit(1)
	}
	if setupILA2Count > 0 || setupILA3Count > 0 {
		logger.Info("backfill data setup sinyal selesai", "ila2", setupILA2Count, "ila3", setupILA3Count)
	}

	// Tahap 1 penggantian subscription.strategy: salin pilihan metode lama ke
	// saklar per akun. Kolom lama sengaja TIDAK dihapus di sini agar rollback
	// masih mungkin; penghapusan menyusul setelah saklar terbukti stabil.
	saklarDisalin, err := repository.BackfillAccountPairStrategy(ctx, db)
	if err != nil {
		logger.Error("salin saklar metode gagal", "error", err.Error())
		os.Exit(1)
	}

	// Tahap 2: kolom lama dihapus setelah dipastikan seluruh langganan aktif
	// punya saklar. Bila belum, fungsi menolak dan migrasi berhenti sebelum
	// ada data preferensi yang hilang.
	kolomDihapus, err := repository.DropSubscriptionStrategy(ctx, db)
	if err != nil {
		logger.Error("hapus kolom subscription.strategy gagal", "error", err.Error())
		os.Exit(1)
	}

	legacyILA3TFDihapus, err := repository.CleanupLegacyILA3Timeframes(ctx, db)
	if err != nil {
		logger.Error("bersihkan legacy timeframe ila-3.0 gagal", "error", err.Error())
		os.Exit(1)
	}

	// Akun support lama dan akun admin tanpa role RBAC dipindahkan ke model baru.
	moved, err := roles.MigrateLegacySupport(ctx)
	if err != nil {
		logger.Error("migrasi akun support gagal", "error", err.Error())
		os.Exit(1)
	}
	filled, err := roles.SyncAdminRoleID(ctx, authz.RoleSuperadmin)
	if err != nil {
		logger.Error("migrasi role admin gagal", "error", err.Error())
		os.Exit(1)
	}

	legalRepo := repository.NewLegalRepository(db)
	// Dokumen legal versi 1 diterbitkan hanya bila slug itu belum punya versi
	// sama sekali, sehingga perubahan isi oleh admin tidak tertimpa.
	seeded, err := legalRepo.SeedInitialDrafts(ctx, legal.Drafts(), time.Now().UTC())
	if err != nil {
		logger.Error("dokumen legal awal gagal disiapkan", "error", err.Error())
		os.Exit(1)
	}

	// Isi halaman publik diisi sekali; suntingan admin tidak pernah tertimpa
	// migrasi berikutnya.
	pagesSeeded, err := repository.SeedPages(ctx, db, pagecontent.Seeds(), time.Now().UTC())
	if err != nil {
		logger.Error("isi halaman awal gagal disiapkan", "error", err.Error())
		os.Exit(1)
	}

	legalRefreshed := 0
	pagesRefreshed := 0
	if *refreshPublicCopy {
		legalRefreshed, err = legalRepo.RefreshSystemDrafts(ctx, legal.Drafts(), time.Now().UTC())
		if err != nil {
			logger.Error("pembaruan dokumen legal sistem gagal", "error", err.Error())
			os.Exit(1)
		}
		pagesRefreshed, err = repository.RefreshSystemPages(ctx, db, pagecontent.Seeds(), time.Now().UTC())
		if err != nil {
			logger.Error("pembaruan halaman publik sistem gagal", "error", err.Error())
			os.Exit(1)
		}
	}

	faqsSeeded, err := repository.SeedFAQs(ctx, db, pagecontent.DefaultFAQs(), time.Now().UTC())
	if err != nil {
		logger.Error("faq awal gagal disiapkan", "error", err.Error())
		os.Exit(1)
	}

	logger.Info("migrasi selesai",
		"tables", len(models),
		"support_dipindah", moved,
		"admin_dilengkapi", filled,
		"dokumen_legal_diterbitkan", seeded,
		"dokumen_legal_diperbarui", legalRefreshed,
		"halaman_disiapkan", pagesSeeded,
		"halaman_diperbarui", pagesRefreshed,
		"faq_disiapkan", faqsSeeded,
		"pair_disiapkan", pairsSeeded,
		"saklar_metode_disalin", saklarDisalin,
		"kolom_strategy_dihapus", kolomDihapus,
		"legacy_ila3_tf_dihapus", legacyILA3TFDihapus,
		"superadmin_dikunci", superadminDikunci,
		"pioneer_dipromosikan", pioneerPromoted,
	)
}
