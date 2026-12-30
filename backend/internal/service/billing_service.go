package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"strconv"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/audit"
	"ila/backend/internal/dto"
	"ila/backend/internal/fx"
	"ila/backend/internal/model"
	"ila/backend/internal/payment"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

// BillingService mengurus checkout, webhook, dan masa tenggang.
//
// Aturan yang tidak boleh dilanggar: halaman sukses TIDAK menaikkan tier.
// Hanya webhook bertanda tangan sah yang boleh mengubah langganan.
type BillingService interface {
	Checkout(ctx context.Context, userID string, req dto.CheckoutRequest) (*dto.CheckoutResult, error)
	HandleWebhook(ctx context.Context, header map[string]string, body []byte) error
	HandleWebhookForRail(ctx context.Context, rail string, header map[string]string, body []byte) error
	Invoices(ctx context.Context, userID string) ([]dto.InvoiceItem, error)
	InvoiceByNumber(ctx context.Context, userID, number string) (*dto.InvoiceItem, error)
	CancelInvoice(ctx context.Context, userID, number string) (*dto.InvoiceItem, error)
	SyncInvoiceStatus(ctx context.Context, userID, number string) (*dto.InvoiceItem, error)
	PaymentMethods(ctx context.Context, amountUSDCents int64) ([]payment.PaymentMethodOption, error)
	Subscription(ctx context.Context, userID string) (*dto.SubscriptionItem, error)
	ScheduleDowngrade(ctx context.Context, userID, planCode string) (*dto.SubscriptionItem, error)
	CancelScheduledDowngrade(ctx context.Context, userID string) (*dto.SubscriptionItem, error)
	RunGraceSweep(ctx context.Context) (int, error)
	RedeemCredit(ctx context.Context, userID string, code string) (*dto.CreditSummary, error)
	// ActivatePlan dipakai admin saat mencatat pembayaran manual: hak paket
	// diberikan lewat jalur yang sama dengan webhook agar periodenya konsisten.
	ActivatePlan(ctx context.Context, userID, planCode string, periodStart, periodEnd time.Time) error
}

// BillingStore adalah data yang dibutuhkan billing.
type BillingStore interface {
	FindPlan(ctx context.Context, code string) (*model.Plan, error)
	CreditBalance(ctx context.Context, userID string) (int64, error)
	ApplyCredit(ctx context.Context, input *repository.ApplyCreditInput) (int64, error)
	NextInvoiceNumber(ctx context.Context, at time.Time) (string, error)
	CreateInvoice(ctx context.Context, invoice *model.Invoice) error
	FindInvoiceByNumber(ctx context.Context, number string) (*model.Invoice, error)
	FindInvoiceByID(ctx context.Context, id string) (*model.Invoice, error)
	UpdateInvoice(ctx context.Context, invoice *model.Invoice) error
	ListInvoices(ctx context.Context, userID string, limit int) ([]model.Invoice, error)
	SavePayment(ctx context.Context, payment *model.Payment) (bool, error)
	SaveRedemption(ctx context.Context, redemption *model.CouponRedemption) error
	ActiveSubscription(ctx context.Context, userID string) (*model.SubscriptionRecord, error)
	UpsertSubscription(ctx context.Context, sub *model.SubscriptionRecord) error
	ExtendTier(ctx context.Context, userID, planCode string, start, end time.Time) error
	DowngradeExpired(ctx context.Context, at time.Time) ([]string, error)
	ExpireOverdue(ctx context.Context, at time.Time) (int64, error)
	StartGrace(ctx context.Context, at time.Time) ([]string, error)
	AddRefund(ctx context.Context, refund *model.Refund) error
}

// creditRedeemer menukar kode kredit menjadi saldo.
type creditRedeemer interface {
	Redeem(ctx context.Context, userID, code string, now time.Time) (int64, error)
}

type billingService struct {
	users    BillingUserReader
	store    BillingStore
	codes    creditRedeemer
	pricing  PricingService
	coupons  couponLookup
	gateway  payment.Gateway
	registry *payment.Registry
	fx       fx.RateProvider
	audit    AdminAudit
	// gate nil berarti pintar terbuka (perilaku lama).
	gate                 AccessGate
	billingHideDays      func(context.Context) int
	hasActiveLaunchPromo func(context.Context) bool
	discordRoles         DiscordRoleSyncer
	blockSandboxCheckout bool
	now                  func() time.Time
	syncMu               sync.Mutex
	lastSync             map[string]time.Time
}

// couponLookup membaca id kupon berdasarkan kode untuk dicatat pemakaiannya.
type couponLookup interface {
	FindCouponByCode(ctx context.Context, code string) (*model.Coupon, error)
}

// NewBillingService merangkai billing.
// BillingUserReader membaca akun untuk memeriksa verifikasi email.
type BillingUserReader interface {
	FindByID(ctx context.Context, id string) (*model.User, error)
}

func NewBillingService(users BillingUserReader, store BillingStore, pricing PricingService, coupons couponLookup, gateway payment.Gateway, recorder AdminAudit, codes creditRedeemer) BillingService {
	return &billingService{
		users: users,
		store: store, pricing: pricing, coupons: coupons, gateway: gateway, audit: recorder, codes: codes,
		now: func() time.Time { return time.Now().UTC() },
	}
}

// SetAccessGate memasang penjaga mode undangan. Dipanggil setelah perakitan
// agar pemanggil lama tetap sah tanpa gerbang.
func (s *billingService) SetAccessGate(gate AccessGate) {
	s.gate = gate
}

// SetVisibilityGate memasang penjaga sementara untuk checkout berbayar selama
// BILLING_HIDE_UNTIL_DAYS_LEFT aktif (> 0). Kupon gratis ($0) & ActivatePlan admin
// tidak pernah diblokir oleh gerbang ini.
func (s *billingService) SetVisibilityGate(hideDaysFn func(context.Context) int, hasActiveLaunchPromoFn func(context.Context) bool) {
	s.billingHideDays = hideDaysFn
	s.hasActiveLaunchPromo = hasActiveLaunchPromoFn
}

// SetBillingVisibilityGate memasang gerbang visibilitas billing pada BillingService.
func SetBillingVisibilityGate(b BillingService, hideDaysFn func(context.Context) int, hasActiveLaunchPromoFn func(context.Context) bool) {
	if setter, ok := b.(interface {
		SetVisibilityGate(func(context.Context) int, func(context.Context) bool)
	}); ok {
		setter.SetVisibilityGate(hideDaysFn, hasActiveLaunchPromoFn)
	}
}

// SetPaymentRegistry memasang registry hybrid rail (fiat + crypto).
func (s *billingService) SetPaymentRegistry(reg *payment.Registry) {
	s.registry = reg
}

// SetFXProvider memasang penyedia kurs USD->IDR untuk konversi rail fiat.
func (s *billingService) SetFXProvider(provider fx.RateProvider) {
	s.fx = provider
}

// SetDiscordRoleSync memasang penyinkron role tier Discord (opsional).
func (s *billingService) SetDiscordRoleSync(syncer DiscordRoleSyncer) {
	s.discordRoles = syncer
}

// SetBillingDiscordRoleSync memasang penyinkron role Discord ke BillingService.
func SetBillingDiscordRoleSync(b BillingService, syncer DiscordRoleSyncer) {
	if setter, ok := b.(interface{ SetDiscordRoleSync(DiscordRoleSyncer) }); ok {
		setter.SetDiscordRoleSync(syncer)
	}
}

func (s *billingService) syncDiscordRole(ctx context.Context, userID string) {
	if s.discordRoles != nil && strings.TrimSpace(userID) != "" {
		s.discordRoles.SyncUser(ctx, userID)
	}
}

// SetBillingRegistry memasang registry rail ke BillingService.
func SetBillingRegistry(b BillingService, reg *payment.Registry) {
	if setter, ok := b.(interface{ SetPaymentRegistry(*payment.Registry) }); ok {
		setter.SetPaymentRegistry(reg)
	}
}

// SetBlockSandboxCheckout mencegah pengguna biasa melakukan checkout pada gateway sandbox di produksi.
func (s *billingService) SetBlockSandboxCheckout(block bool) {
	s.blockSandboxCheckout = block
}

// SetBillingBlockSandboxCheckout memasang penjaga anti-sandbox ke BillingService.
func SetBillingBlockSandboxCheckout(b BillingService, block bool) {
	if setter, ok := b.(interface{ SetBlockSandboxCheckout(bool) }); ok {
		setter.SetBlockSandboxCheckout(block)
	}
}

func isGatewaySandbox(gw payment.Gateway) bool {
	if gw == nil {
		return false
	}
	if s, ok := gw.(interface{ IsSandbox() bool }); ok {
		return s.IsSandbox()
	}
	return false
}

// SetBillingFX memasang penyedia kurs ke BillingService.
func SetBillingFX(b BillingService, provider fx.RateProvider) {
	if setter, ok := b.(interface{ SetFXProvider(fx.RateProvider) }); ok {
		setter.SetFXProvider(provider)
	}
}

func (s *billingService) gatewayForRail(rail string) payment.Gateway {
	if s.registry != nil {
		return s.registry.ForRail(rail)
	}
	if s.gateway != nil {
		return s.gateway
	}
	return payment.NewManual()
}

func (s *billingService) resolveRail(methodCode string) string {
	if s.registry != nil {
		return payment.ResolveRail(methodCode)
	}
	return payment.RailFiat
}

// runBillingTx menjalankan fn di dalam satu transaksi database jika store
// mendukungnya (PostgreSQL); pada mock in-memory tetap berjalan langsung.
func (s *billingService) runBillingTx(ctx context.Context, fn func(store BillingStore, coupons couponLookup) error) error {
	if txCapable, ok := s.store.(repository.BillingTx); ok {
		return txCapable.RunInTx(ctx, func(tx repository.BillingStore) error {
			return fn(tx, tx)
		})
	}
	return fn(s.store, s.coupons)
}

type reusableInvoiceFinder interface {
	FindReusablePendingInvoice(ctx context.Context, userID, planCode, paymentMethod, couponCode string, minExpiresAt time.Time) (*model.Invoice, error)
}

type invoiceForUpdateFinder interface {
	FindInvoiceByNumberForUpdate(ctx context.Context, number string) (*model.Invoice, error)
}

type redemptionDeleter interface {
	DeleteRedemptionByInvoice(ctx context.Context, invoiceID string) error
}

type pendingInvoiceLister interface {
	ListPendingInvoicesByUserForUpdate(ctx context.Context, userID, excludeInvoiceID string) ([]model.Invoice, error)
}

// Checkout membuat invoice dan meminta data pembayaran ke gateway.
// Endpoint ini hanya dapat diakses pengguna terautentikasi sehingga tetap
// berjalan untuk pengguna terdaftar walau pendaftaran publik masih invite-only.
func (s *billingService) Checkout(ctx context.Context, userID string, req dto.CheckoutRequest) (*dto.CheckoutResult, error) {
	// Pembayaran dikunci sampai email terbukti: tanpa itu, akun hasil salah
	// ketik akan menerima invoice yang tidak bisa dipulihkan (plans/17 §2.5).
	var checkoutUser *model.User
	var customerEmail, customerName, customerDiscordID string
	if s.users != nil {
		user, err := s.users.FindByID(ctx, userID)
		if err != nil {
			return nil, err
		}
		if user.EmailVerifiedAt == nil {
			return nil, ErrEmailNotVerified
		}
		checkoutUser = user
		customerEmail = user.Email
		customerName = user.Name
		if user.DiscordUserID != nil {
			customerDiscordID = strings.TrimSpace(*user.DiscordUserID)
		}
	}
	quote, err := s.pricing.Quote(ctx, userID, req.PlanCode, req.CouponCode, req.UseCredit)
	if err != nil {
		return nil, err
	}
	if quote.TotalUSDCents > 0 && s.billingHideDays != nil && checkoutUser != nil {
		if hideDays := s.billingHideDays(ctx); hideDays > 0 {
			now := s.now()
			if checkoutUser.Tier != "" && checkoutUser.Tier != model.TierFree && checkoutUser.Tier != model.TierPioneer {
				if checkoutUser.TierExpiresAt == nil {
					return nil, errors.Join(apperror.ErrForbidden, fmt.Errorf("perpanjangan & perubahan paket dibuka kembali %d hari sebelum masa aktif berakhir", hideDays))
				}
				daysLeft := int(math.Ceil(checkoutUser.TierExpiresAt.Sub(now).Hours() / 24))
				if daysLeft > hideDays {
					return nil, errors.Join(apperror.ErrForbidden, fmt.Errorf("perpanjangan & perubahan paket dibuka kembali %d hari sebelum masa aktif berakhir", hideDays))
				}
			} else if (checkoutUser.Tier == "" || checkoutUser.Tier == model.TierFree) && s.hasActiveLaunchPromo != nil && s.hasActiveLaunchPromo(ctx) {
				return nil, errors.Join(apperror.ErrForbidden, errors.New("gunakan klaim promo gratis bulan pertama di dashboard setelah bergabung ke Discord"))
			}
		}
	}
	if quote.CouponEligibility != nil && !quote.CouponEligibility.Eligible {
		msg := quote.CouponEligibility.BlockingReason
		if msg == "" {
			msg = "akun Anda belum memenuhi syarat untuk menggunakan voucher ini"
		}
		return nil, validation(msg)
	}
	if !quote.CanCheckout {
		if quote.RequiresScheduleDowngrade {
			return nil, validation("perubahan ke paket lebih rendah baru berlaku setelah periode aktif selesai; gunakan fitur jadwalkan ganti paket")
		}
		if quote.RenewalBlockedReason != "" {
			return nil, validation(quote.RenewalBlockedReason)
		}
		return nil, validation("paket ini tidak dapat diproses untuk checkout saat ini")
	}

	now := s.now()
	methodCode := strings.ToUpper(strings.TrimSpace(req.PaymentMethod))
	rail := s.resolveRail(methodCode)
	gw := s.gatewayForRail(rail)
	if quote.TotalUSDCents > 0 {
		if gw == nil {
			return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("gateway pembayaran sedang tidak tersedia"))
		}
		if s.blockSandboxCheckout && isGatewaySandbox(gw) {
			return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("metode pembayaran ini sedang dalam pemeliharaan"))
		}
	} else if gw == nil {
		gw = payment.NewManual()
	}
	if methodCode == "" && rail == payment.RailFiat {
		if _, ok := gw.(payment.DirectGateway); ok {
			methodCode = "SP"
		}
	}

	// Cegah tagihan kembar akibat klik ganda: jika pengguna sudah punya invoice
	// pending yang masih berlaku (>5 menit) dengan parameter identik, kembalikan
	// tagihan tersebut tanpa membuat transaksi baru atau memotong kredit ulang.
	if quote.TotalUSDCents > 0 && !req.UseCredit {
		if finder, ok := s.store.(reusableInvoiceFinder); ok {
			if existing, err := finder.FindReusablePendingInvoice(
				ctx, userID, quote.PlanCode, methodCode, quote.CouponCode, now.Add(5*time.Minute),
			); err == nil && existing != nil &&
				existing.TotalUSDCents == quote.TotalUSDCents &&
				(existing.BillingAction == "" || existing.BillingAction == quote.BillingAction) {
				return &dto.CheckoutResult{
					InvoiceNumber:   existing.Number,
					Rail:            existing.Rail,
					PayableCurrency: existing.PayableCurrency,
					TotalUSDCents:   existing.TotalUSDCents,
					FXRate:          existing.FXRate,
					TotalIDR:        existing.TotalIDR,
					FeeIDR:          existing.FeeIDR,
					PaymentMethod:   existing.PaymentMethod,
					Reference:       existing.GatewayRef,
					PaymentURL:      existing.PaymentURL,
					VANumber:        existing.VANumber,
					QRString:        existing.QRString,
					ExpiresAt:       dto.NewTimePair(existing.ExpiresAt),
					Status:          existing.Status,
				}, nil
			}
		}
	}

	// Periode dihitung sekali di sini dan dipakai lagi saat pembayaran tuntas,
	// sehingga angka yang tertera di invoice sama dengan hak yang diberikan.
	// Perpanjangan menyambung periode berjalan; upgrade Opsi A dan downgrade
	// periode baru dimulai hari ini selama 1 bulan penuh.
	periodStart := now
	if quote.BillingAction == model.BillingActionRenew || quote.BillingAction == "" {
		if sub, subErr := s.store.ActiveSubscription(ctx, userID); subErr == nil && sub != nil && sub.CurrentPeriodEnd.After(now) {
			periodStart = sub.CurrentPeriodEnd
		}
	}
	// Kupon pra-peluncuran/promo dapat menjadwalkan mulainya paket (ActivationStartsAt)
	// dan/atau mengunci tanggal berakhir serentak (ActivationEndsAt), misalnya
	// klaim 27 Des aktif 1 Jan-1 Feb dan klaim 15 Jan aktif 15 Jan-1 Feb.
	var couponFixedEnd *time.Time
	if quote.CouponCode != "" && s.coupons != nil {
		if coupon, cErr := s.coupons.FindCouponByCode(ctx, quote.CouponCode); cErr == nil && coupon != nil {
			if quote.TotalUSDCents == 0 && quote.AllowFreeCheckout &&
				coupon.ActivationStartsAt != nil && coupon.ActivationStartsAt.After(now) {
				periodStart = coupon.ActivationStartsAt.UTC()
			}
			if coupon.ActivationEndsAt != nil && !coupon.ActivationEndsAt.IsZero() {
				fixedEnd := coupon.ActivationEndsAt.UTC()
				couponFixedEnd = &fixedEnd
			}
		}
	}
	periodEnd := periodStart.AddDate(0, 1, 0)
	if couponFixedEnd != nil {
		if !couponFixedEnd.After(periodStart) {
			return nil, validation("masa aktif paket dari kupon ini sudah berakhir")
		}
		periodEnd = *couponFixedEnd
	}
	expiresAt := now.Add(24 * time.Hour)
	number, err := s.store.NextInvoiceNumber(ctx, now)
	if err != nil {
		return nil, err
	}

	payableCurrency := "IDR"
	if rail == payment.RailCrypto || quote.TotalUSDCents == 0 {
		payableCurrency = "USD"
	}

	billingAction := quote.BillingAction
	if billingAction == "" {
		billingAction = model.BillingActionNew
	}
	invoice := &model.Invoice{
		Number: number, UserID: userID, PlanCode: quote.PlanCode,
		BillingAction: billingAction, ReplacedPlanCode: quote.CurrentPlanCode,
		Rail: rail, PayableCurrency: payableCurrency,
		AmountUSDCents: quote.SubtotalUSDCents, ProrationUSDCents: quote.ProrationUSDCents,
		DiscountUSDCents: quote.DiscountUSDCents,
		CreditUSDCents:   quote.CreditUsedUSDCents, TotalUSDCents: quote.TotalUSDCents,
		Status: model.InvoicePending, CouponCode: quote.CouponCode,
		PeriodStart: periodStart, PeriodEnd: periodEnd, ExpiresAt: expiresAt,
		Gateway: gw.Name(), CreatedAt: now, UpdatedAt: now,
	}

	// Tagihan gratis (total 0) langsung dilunasi & diaktifkan secara atomik di
	// activateWithStore di bawah, tanpa menghubungi gateway pembayaran.
	paymentURL := ""
	if quote.TotalUSDCents > 0 {
		if rail == payment.RailFiat {
			if s.fx != nil {
				fxQuote, fxErr := s.fx.USDToIDR(ctx)
				if fxErr != nil {
					return nil, errors.Join(
						apperror.ErrServiceUnavailable,
						errors.New("kurs mata uang sedang tidak tersedia"),
						fxErr,
					)
				}
				invoice.FXRate = fxQuote.Rate
				invoice.TotalIDR = fx.ConvertUSDCentsToIDR(quote.TotalUSDCents, fxQuote.Rate, 500)
			} else if quote.EstimatedIDR > 0 {
				invoice.FXRate = quote.FXRate
				invoice.TotalIDR = quote.EstimatedIDR
			} else if _, isDuitku := gw.(*payment.Duitku); isDuitku {
				return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("kurs mata uang belum dikonfigurasi"))
			} else {
				// Unit test dengan gateway mock tanpa penyedia kurs.
				invoice.TotalIDR = quote.TotalUSDCents
			}
		}

		var (
			txn *payment.Transaction
			err error
		)
		if direct, ok := gw.(payment.DirectGateway); ok {
			txn, err = direct.CreateDirectTransaction(ctx, payment.CreateInput{
				InvoiceNumber:  number,
				AmountIDR:      invoice.TotalIDR,
				AmountUSDCents: quote.TotalUSDCents,
				PaymentMethod:  methodCode,
				CustomerEmail:  customerEmail,
				CustomerName:   customerName,
				ProductDetails: "Langganan ILA Platform (" + strings.ToUpper(quote.PlanCode) + ")",
			})
		} else {
			amountForLegacy := invoice.TotalIDR
			if rail == payment.RailCrypto {
				amountForLegacy = quote.TotalUSDCents
			}
			txn, err = gw.CreateTransaction(ctx, number, amountForLegacy)
		}
		if err != nil {
			// Pesan ke pengguna tetap umum, tetapi penyebabnya harus ikut
			// terbawa: tanpa itu kegagalan gateway tidak bisa ditelusuri
			// dari log (bentuk balasan gateway bisa berubah).
			return nil, errors.Join(
				apperror.ErrServiceUnavailable,
				errors.New("gateway pembayaran sedang tidak tersedia"),
				err,
			)
		}
		invoice.GatewayRef = txn.Reference
		invoice.PaymentMethod = txn.PaymentMethod
		invoice.PaymentURL = txn.PaymentURL
		invoice.VANumber = txn.VANumber
		invoice.QRString = txn.QRString
		invoice.FeeIDR = txn.FeeIDR
		invoice.ExpiresAt = txn.ExpiresAt
		paymentURL = txn.PaymentURL
	}

	// Simpan invoice, pemakaian kupon, potongan kredit, dan aktivasi (bila total 0)
	// secara atomik dalam satu transaksi DB agar tidak pernah terjadi split state.
	var (
		auditEntry   *AuditEntry
		cancelAudits []AuditEntry
	)
	if err := s.runBillingTx(ctx, func(store BillingStore, coupons couponLookup) error {
		// Batalkan tagihan pending lama milik pengguna (beserta pengembalian kredit &
		// pelepasan kupon yang belum terbayar) agar ganti metode tidak meninggalkan
		// tagihan "Menunggu" menumpuk di riwayat.
		entries, err := s.cancelOtherPendingInvoices(ctx, store, userID, "", now, "digantikan tagihan baru "+number)
		if err != nil {
			return err
		}
		cancelAudits = append(cancelAudits, entries...)

		if err := store.CreateInvoice(ctx, invoice); err != nil {
			return err
		}
		if quote.CouponCode != "" {
			var (
				coupon *model.Coupon
				err    error
			)
			if locker, ok := coupons.(interface {
				FindCouponByCodeForUpdate(ctx context.Context, code string) (*model.Coupon, error)
			}); ok {
				coupon, err = locker.FindCouponByCodeForUpdate(ctx, quote.CouponCode)
			} else {
				coupon, err = coupons.FindCouponByCode(ctx, quote.CouponCode)
			}
			if err != nil {
				return err
			}
			if quotaStore, ok := store.(interface {
				CountRedemptions(ctx context.Context, couponID string) (int64, error)
				CountUserRedemptions(ctx context.Context, couponID, userID string) (int64, error)
			}); ok {
				if coupon.MaxRedemptions > 0 {
					totalUsed, err := quotaStore.CountRedemptions(ctx, coupon.ID)
					if err != nil {
						return err
					}
					if totalUsed >= int64(coupon.MaxRedemptions) {
						return validation("kuota voucher promo ini sudah habis")
					}
				}
				if coupon.MaxPerUser > 0 {
					userUsed, err := quotaStore.CountUserRedemptions(ctx, coupon.ID, userID)
					if err != nil {
						return err
					}
					if userUsed >= int64(coupon.MaxPerUser) {
						return validation("anda sudah memakai kode kupon ini")
					}
				}
			}
			if antiAbuseStore, ok := store.(pricingDiscordRedemptionStore); ok {
				if customerDiscordID != "" {
					if usedByDiscord, err := antiAbuseStore.CountDiscordRedemptions(ctx, coupon.ID, customerDiscordID); err != nil {
						return err
					} else if usedByDiscord > 0 {
						return validation("akun Discord ini sudah pernah dipakai untuk mengklaim voucher ini")
					}
				}
				if coupon.PreventRepeatFreePromo {
					if hasFree, err := antiAbuseStore.HasFreePromoRedemption(ctx, userID, customerDiscordID); err != nil {
						return err
					} else if hasFree {
						return validation("promo gratis hanya berlaku satu kali per pengguna dan akun Discord")
					}
				}
			}
			if err := store.SaveRedemption(ctx, &model.CouponRedemption{
				CouponID:         coupon.ID,
				UserID:           userID,
				DiscordUserID:    customerDiscordID,
				IsFreeCheckout:   quote.TotalUSDCents == 0 && coupon.AllowFreeCheckout,
				InvoiceID:        invoice.ID,
				DiscountUSDCents: quote.DiscountUSDCents,
				RedeemedAt:       now,
			}); err != nil {
				return err
			}
		}
		if quote.CreditUsedUSDCents > 0 {
			invoiceID := invoice.ID
			if _, err := store.ApplyCredit(ctx, &repository.ApplyCreditInput{
				UserID: userID, DeltaUSDCents: -quote.CreditUsedUSDCents, Kind: model.CreditKindUsed,
				InvoiceID: &invoiceID, Reason: "pemakaian kredit pada invoice " + number,
			}); err != nil {
				return err
			}
		}
		if quote.TotalUSDCents == 0 {
			entry, err := s.activateWithStore(ctx, store, invoice, now)
			if err != nil {
				return err
			}
			auditEntry = entry
		}
		return nil
	}); err != nil {
		return nil, err
	}

	for _, entry := range cancelAudits {
		if err := s.audit.Record(ctx, entry); err != nil {
			return nil, err
		}
	}
	if auditEntry != nil {
		if err := s.audit.Record(ctx, *auditEntry); err != nil {
			return nil, err
		}
	}
	if quote.TotalUSDCents == 0 {
		s.syncDiscordRole(ctx, userID)
	}

	return &dto.CheckoutResult{
		InvoiceNumber:   number,
		Rail:            invoice.Rail,
		PayableCurrency: invoice.PayableCurrency,
		TotalUSDCents:   invoice.TotalUSDCents,
		FXRate:          invoice.FXRate,
		TotalIDR:        invoice.TotalIDR,
		FeeIDR:          invoice.FeeIDR,
		PaymentMethod:   invoice.PaymentMethod,
		Reference:       invoice.GatewayRef,
		PaymentURL:      paymentURL,
		VANumber:        invoice.VANumber,
		QRString:        invoice.QRString,
		ExpiresAt:       dto.NewTimePair(invoice.ExpiresAt),
		Status:          invoice.Status,
	}, nil
}

// HandleWebhook memproses webhook rail fiat bawaan (kompatibel endpoint lama).
func (s *billingService) HandleWebhook(ctx context.Context, header map[string]string, body []byte) error {
	return s.HandleWebhookForRail(ctx, payment.RailFiat, header, body)
}

// HandleWebhookForRail memproses webhook untuk rail tertentu (fiat atau crypto)
// dengan tujuh langkah berurutan dan kunci baris FOR UPDATE.
func (s *billingService) HandleWebhookForRail(ctx context.Context, rail string, header map[string]string, body []byte) error {
	if rail == "" {
		rail = payment.RailFiat
	}
	gw := s.gatewayForRail(rail)

	// 1. Verifikasi tanda tangan & status di gateway (di luar transaksi DB).
	if err := gw.VerifyWebhook(ctx, header, body); err != nil {
		if errors.Is(err, payment.ErrDisabled) {
			return errors.Join(apperror.ErrServiceUnavailable, errors.New("gateway belum dikonfigurasi"))
		}
		return errors.Join(apperror.ErrUnauthorized, errors.New("tanda tangan webhook tidak sah"))
	}
	// 2. Urai isi webhook.
	event, err := gw.ParseWebhook(body)
	if err != nil {
		return errors.Join(apperror.ErrBadRequest, err)
	}

	// Transaksi uji sandbox admin (ILA-SBX-*) sengaja tidak disimpan di tabel invoice.
	// Setelah VerifyWebhook lulus, balas sukses agar gateway tidak melakukan retry terus-menerus.
	if strings.HasPrefix(event.InvoiceNumber, "ILA-SBX-") {
		return nil
	}

	return s.processGatewayEvent(ctx, rail, gw.Name(), event, body)
}

// processGatewayEvent menjalankan langkah 3–7 pemrosesan status terverifikasi dari
// webhook maupun active status sync dalam satu transaksi DB berkunci FOR UPDATE.
func (s *billingService) processGatewayEvent(ctx context.Context, rail, gwName string, event *payment.WebhookEvent, body []byte) error {
	var (
		auditEntry      *AuditEntry
		cancelAudits    []AuditEntry
		activatedUserID string
	)
	if err := s.runBillingTx(ctx, func(store BillingStore, _ couponLookup) error {
		// 3. Temukan & kunci baris invoice (FOR UPDATE) agar eksklusif.
		var (
			invoice *model.Invoice
			findErr error
		)
		if locker, ok := store.(invoiceForUpdateFinder); ok {
			invoice, findErr = locker.FindInvoiceByNumberForUpdate(ctx, event.InvoiceNumber)
		} else {
			invoice, findErr = store.FindInvoiceByNumber(ctx, event.InvoiceNumber)
		}
		if findErr != nil {
			return findErr
		}
		if invoice.Rail != "" && invoice.Rail != rail {
			return errors.Join(apperror.ErrBadRequest, errors.New("rail webhook tidak sesuai dengan tagihan"))
		}
		if rail == payment.RailCrypto && invoice.GatewayRef != "" && event.TransactionID != "" && event.TransactionID != invoice.GatewayRef {
			return errors.Join(apperror.ErrBadRequest, errors.New("referensi transaksi kripto tidak cocok dengan tagihan"))
		}

		payCurrency := event.Currency
		if payCurrency == "" {
			if rail == payment.RailCrypto {
				payCurrency = "USD"
			} else {
				payCurrency = "IDR"
			}
		}
		amountUSDCents := event.AmountUSDCents
		if rail == payment.RailFiat && amountUSDCents == 0 && event.AmountIDR >= invoice.TotalIDR {
			amountUSDCents = invoice.TotalUSDCents
		}

		// 4. Tangani status selain lunas tanpa memakan slot idempotency (gateway, gateway_txn_id)
		// di tabel payment:
		// - Status non-final (mis. OxaPay "Paying") tidak mengubah invoice.
		// - Status expired/cancelled hanya menutup invoice pending sehingga manual_accept
		//   (Paid) pada track_id yang sama tetap dapat diproses bila dana menyusul masuk.
		switch event.Status {
		case payment.StatusPaid:
			// lanjut catat pembayaran lunas dan aktifkan paket
		case payment.StatusExpired, payment.StatusCancelled:
			entry, err := s.closeInvoiceWithStore(ctx, store, invoice, event.Status)
			if err != nil {
				return err
			}
			auditEntry = entry
			return nil
		default:
			return nil
		}

		// 5. Catat pembayaran lunas secara idempoten. Bila gagal di langkah berikut,
		// seluruh transaksi rollback sehingga retry gateway tetap bisa memproses.
		isNew, err := store.SavePayment(ctx, &model.Payment{
			InvoiceID: invoice.ID, Gateway: gwName,
			GatewayTxnID:   event.TransactionID,
			AmountUSDCents: amountUSDCents, AmountIDR: event.AmountIDR, Currency: payCurrency,
			Status: event.Status, SignatureValid: true,
			RawPayload: truncateRaw(body), ReceivedAt: s.now(),
		})
		if err != nil {
			return err
		}
		if !isNew {
			return nil
		}

		// 6. Nominal harus cukup; kurang bayar tidak menaikkan tier.
		if rail == payment.RailCrypto {
			// OxaPay mengizinkan under_paid_coverage hingga 1% saat menandai Paid.
			minAcceptable := invoice.TotalUSDCents - (invoice.TotalUSDCents / 100)
			if event.AmountUSDCents < minAcceptable {
				return nil
			}
		} else {
			if event.AmountIDR < invoice.TotalIDR {
				return nil
			}
		}

		// 7. Tandai lunas dan aktifkan langganan dalam transaksi yang sama.
		now := s.now()
		entry, err := s.activateWithStore(ctx, store, invoice, now)
		if err != nil {
			return err
		}
		auditEntry = entry
		activatedUserID = invoice.UserID

		// Bersihkan sisa tagihan pending lain milik pengguna agar tidak tertinggal "Menunggu".
		superseded, err := s.cancelOtherPendingInvoices(ctx, store, invoice.UserID, invoice.ID, now, "tagihan "+invoice.Number+" sudah lunas")
		if err != nil {
			return err
		}
		cancelAudits = append(cancelAudits, superseded...)
		return nil
	}); err != nil {
		return err
	}

	for _, entry := range cancelAudits {
		if err := s.audit.Record(ctx, entry); err != nil {
			return err
		}
	}
	if auditEntry != nil {
		if err := s.audit.Record(ctx, *auditEntry); err != nil {
			return err
		}
	}
	if activatedUserID != "" {
		s.syncDiscordRole(ctx, activatedUserID)
	}
	return nil
}

// closeInvoice menutup invoice pending memakai store utama (dipakai juga oleh unit test).
func (s *billingService) closeInvoice(ctx context.Context, invoice *model.Invoice, status string) error {
	entry, err := s.closeInvoiceWithStore(ctx, s.store, invoice, status)
	if err != nil {
		return err
	}
	if entry != nil {
		return s.audit.Record(ctx, *entry)
	}
	return nil
}

// closeInvoiceWithStore mencatat invoice yang mati di sisi gateway dan melepas
// kupon/kredit yang sempat terikat bila invoice belum terbayar.
// Hanya invoice pending yang berubah: invoice lunas tidak boleh dibatalkan
// oleh webhook yang datang terlambat.
func (s *billingService) closeInvoiceWithStore(ctx context.Context, store BillingStore, invoice *model.Invoice, status string) (*AuditEntry, error) {
	if invoice.Status != model.InvoicePending {
		return nil, nil
	}
	target := model.InvoiceCancelled
	if status == payment.StatusExpired {
		target = model.InvoiceExpired
	}
	return s.voidPendingInvoiceWithStore(ctx, store, invoice, target, s.now(), "system", "gateway melaporkan tagihan "+status)
}

// voidPendingInvoiceWithStore menutup invoice pending ke status target (cancelled/expired),
// mengembalikan kredit yang terpotong, dan melepas pemakaian kupon dalam transaksi yang sama.
func (s *billingService) voidPendingInvoiceWithStore(
	ctx context.Context,
	store BillingStore,
	invoice *model.Invoice,
	targetStatus string,
	now time.Time,
	actorType string,
	reason string,
) (*AuditEntry, error) {
	if invoice.Status != model.InvoicePending {
		return nil, nil
	}
	invoice.Status = targetStatus
	invoice.UpdatedAt = now
	if err := store.UpdateInvoice(ctx, invoice); err != nil {
		return nil, err
	}
	if invoice.CreditUSDCents > 0 {
		invoiceID := invoice.ID
		if _, err := store.ApplyCredit(ctx, &repository.ApplyCreditInput{
			UserID:        invoice.UserID,
			DeltaUSDCents: invoice.CreditUSDCents,
			Kind:          model.CreditKindRefund,
			InvoiceID:     &invoiceID,
			Reason:        "pengembalian kredit karena tagihan dibatalkan (" + invoice.Number + ")",
		}); err != nil {
			return nil, err
		}
	}
	if deleter, ok := store.(redemptionDeleter); ok && invoice.ID != "" {
		if err := deleter.DeleteRedemptionByInvoice(ctx, invoice.ID); err != nil {
			return nil, err
		}
	}
	return &AuditEntry{
		ActorType:  actorType,
		Action:     audit.InvoiceVoid,
		Reason:     reason,
		TargetType: "invoice",
		TargetID:   invoice.ID,
		After:      map[string]any{"number": invoice.Number, "status": targetStatus},
	}, nil
}

// cancelOtherPendingInvoices membatalkan seluruh invoice pending lain milik userID
// (kecuali excludeInvoiceID) di dalam transaksi DB yang sedang berjalan.
func (s *billingService) cancelOtherPendingInvoices(
	ctx context.Context,
	store BillingStore,
	userID string,
	excludeInvoiceID string,
	now time.Time,
	reason string,
) ([]AuditEntry, error) {
	lister, ok := store.(pendingInvoiceLister)
	if !ok {
		return nil, nil
	}
	others, err := lister.ListPendingInvoicesByUserForUpdate(ctx, userID, excludeInvoiceID)
	if err != nil {
		return nil, err
	}
	entries := make([]AuditEntry, 0, len(others))
	for i := range others {
		entry, err := s.voidPendingInvoiceWithStore(ctx, store, &others[i], model.InvoiceCancelled, now, "system", reason)
		if err != nil {
			return nil, err
		}
		if entry != nil {
			entries = append(entries, *entry)
		}
	}
	return entries, nil
}

// activateWithStore menandai invoice lunas dan memperpanjang langganan di dalam
// store/transaksi yang diberikan.
func (s *billingService) activateWithStore(ctx context.Context, store BillingStore, invoice *model.Invoice, now time.Time) (*AuditEntry, error) {
	if invoice.Status == model.InvoicePaid || invoice.Status == model.InvoiceRefunded {
		return nil, nil
	}
	// Periode sudah dibekukan saat invoice terbit. Menghitung ulang di sini
	// akan membuat hak berbeda dari yang tertulis di invoice, terutama bila
	// pembayaran datang beberapa jam kemudian.
	start := invoice.PeriodStart
	if start.IsZero() {
		start = now
	}
	end := invoice.PeriodEnd
	if !end.After(start) {
		end = start.AddDate(0, 1, 0)
	}
	invoice.Status = model.InvoicePaid
	invoice.PaidAt = &now
	invoice.PeriodStart = start
	invoice.PeriodEnd = end
	invoice.UpdatedAt = now
	if err := store.UpdateInvoice(ctx, invoice); err != nil {
		return nil, err
	}
	if err := store.ExtendTier(ctx, invoice.UserID, invoice.PlanCode, start, end); err != nil {
		return nil, err
	}
	if err := store.UpsertSubscription(ctx, &model.SubscriptionRecord{
		UserID: invoice.UserID, PlanCode: invoice.PlanCode, Status: model.SubStatusActive,
		CurrentPeriodStart: start, CurrentPeriodEnd: end,
		CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		return nil, err
	}
	return &AuditEntry{
		ActorType: "system", Action: audit.InvoicePaid,
		TargetType: "invoice", TargetID: invoice.ID,
		After: map[string]any{
			"number": invoice.Number, "total_usd_cents": invoice.TotalUSDCents,
			"total_idr": invoice.TotalIDR, "rail": invoice.Rail,
			"plan": invoice.PlanCode, "user_id": invoice.UserID,
		},
	}, nil
}

// RedeemCredit menukar kode kredit. Penukaran ganda ditolak repository, bukan
// hanya diperiksa di sini, agar dua permintaan bersamaan tidak lolos.
func (s *billingService) RedeemCredit(ctx context.Context, userID string, code string) (*dto.CreditSummary, error) {
	normalized := strings.ToUpper(strings.TrimSpace(code))
	if normalized == "" {
		return nil, validation("kode kredit wajib diisi")
	}
	if s.codes == nil {
		return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("kode kredit belum tersedia"))
	}
	if _, err := s.codes.Redeem(ctx, userID, normalized, s.now()); err != nil {
		return nil, err
	}

	balance, err := s.store.CreditBalance(ctx, userID)
	if err != nil {
		return nil, err
	}
	return &dto.CreditSummary{UserID: userID, BalanceUSDCents: balance}, nil
}

// ActivatePlan memberi hak paket untuk periode yang sudah ditentukan.
// Dipakai admin setelah pembayaran manual dicatat; tidak ada pembayaran palsu
// yang dibuat, hanya rekaman langganan yang sama bentuknya dengan jalur webhook.
func (s *billingService) ActivatePlan(ctx context.Context, userID, planCode string, periodStart, periodEnd time.Time) error {
	start := periodStart
	if start.IsZero() {
		start = s.now()
	}
	end := periodEnd
	if !end.After(start) {
		end = start.AddDate(0, 1, 0)
	}
	if err := s.store.ExtendTier(ctx, userID, planCode, start, end); err != nil {
		return err
	}
	now := s.now()
	if err := s.store.UpsertSubscription(ctx, &model.SubscriptionRecord{
		UserID: userID, PlanCode: planCode, Status: model.SubStatusActive,
		CurrentPeriodStart: start, CurrentPeriodEnd: end,
		CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		return err
	}
	s.syncDiscordRole(ctx, userID)
	return nil
}

// Invoices menampilkan tagihan milik pengguna.
func (s *billingService) Invoices(ctx context.Context, userID string) ([]dto.InvoiceItem, error) {
	rows, err := s.store.ListInvoices(ctx, userID, 50)
	if err != nil {
		return nil, err
	}
	items := make([]dto.InvoiceItem, 0, len(rows))
	for _, row := range rows {
		items = append(items, toInvoiceItem(row))
	}
	return items, nil
}

// Subscription menampilkan langganan aktif pengguna.
func (s *billingService) Subscription(ctx context.Context, userID string) (*dto.SubscriptionItem, error) {
	sub, err := s.store.ActiveSubscription(ctx, userID)
	if err != nil || sub == nil {
		return nil, nil
	}
	return toSubscriptionItem(sub), nil
}

type downgradeScheduler interface {
	ScheduleDowngrade(ctx context.Context, userID, planCode string, at time.Time) (*model.SubscriptionRecord, error)
}

func toSubscriptionItem(sub *model.SubscriptionRecord) *dto.SubscriptionItem {
	item := &dto.SubscriptionItem{
		PlanCode:          sub.PlanCode,
		Status:            sub.Status,
		PeriodStart:       dto.NewTimePair(sub.CurrentPeriodStart),
		PeriodEnd:         dto.NewTimePair(sub.CurrentPeriodEnd),
		CancelAtEnd:       sub.CancelAtPeriodEnd,
		ScheduledPlanCode: sub.ScheduledPlanCode,
		ScheduledAt:       dto.NewTimePairPtr(sub.ScheduledAt),
	}
	if sub.ScheduledPlanCode != "" {
		item.ScheduledPlanName = model.TierDisplayName(sub.ScheduledPlanCode)
	}
	return item
}

func (s *billingService) ScheduleDowngrade(ctx context.Context, userID, planCode string) (*dto.SubscriptionItem, error) {
	planCode = strings.ToLower(strings.TrimSpace(planCode))
	sched, ok := s.store.(downgradeScheduler)
	if !ok {
		return nil, apperror.ErrServiceUnavailable
	}
	sub, err := s.store.ActiveSubscription(ctx, userID)
	if err != nil {
		return nil, err
	}
	now := s.now()
	if sub == nil || sub.Status != model.SubStatusActive || !sub.CurrentPeriodEnd.After(now) {
		return nil, validation("tidak ada langganan aktif yang dapat dijadwalkan untuk downgrade")
	}
	plan, err := s.store.FindPlan(ctx, planCode)
	if err != nil {
		return nil, err
	}
	if !plan.IsActive || !plan.IsPublic {
		return nil, validation("paket tujuan tidak tersedia untuk dipilih")
	}
	if model.TierRank(plan.Code) >= model.TierRank(sub.PlanCode) {
		return nil, validation("jadwal ganti paket hanya berlaku untuk turun ke paket lebih rendah")
	}
	updated, err := sched.ScheduleDowngrade(ctx, userID, plan.Code, now)
	if err != nil {
		return nil, err
	}
	return toSubscriptionItem(updated), nil
}

func (s *billingService) CancelScheduledDowngrade(ctx context.Context, userID string) (*dto.SubscriptionItem, error) {
	sched, ok := s.store.(downgradeScheduler)
	if !ok {
		return nil, apperror.ErrServiceUnavailable
	}
	updated, err := sched.ScheduleDowngrade(ctx, userID, "", s.now())
	if err != nil {
		return nil, err
	}
	return toSubscriptionItem(updated), nil
}

// RunGraceSweep menjalankan pekerjaan harian uang: tagihan lewat tenggat
// ditutup lebih dulu, lalu langganan masuk masa tenggang dan yang habis
// diturunkan. Tagihan kedaluwarsa tidak mengubah hak paket.
// Posisi berjalan TIDAK disentuh: yang berubah hanya akses entry baru.
func (s *billingService) RunGraceSweep(ctx context.Context) (int, error) {
	now := s.now()

	expired, err := s.store.ExpireOverdue(ctx, now)
	if err != nil {
		return 0, err
	}
	started, err := s.store.StartGrace(ctx, now)
	if err != nil {
		return 0, err
	}
	downgraded, err := s.store.DowngradeExpired(ctx, now)
	if err != nil {
		return 0, err
	}
	for _, uid := range downgraded {
		s.syncDiscordRole(ctx, uid)
	}
	if promoter, ok := s.discordRoles.(interface {
		SyncNewlyActivated(context.Context, time.Duration)
	}); ok {
		promoter.SyncNewlyActivated(ctx, 25*time.Hour)
	}
	return int(expired) + len(started) + len(downgraded), nil
}

func (s *billingService) InvoiceByNumber(ctx context.Context, userID, number string) (*dto.InvoiceItem, error) {
	inv, err := s.store.FindInvoiceByNumber(ctx, strings.TrimSpace(number))
	if err != nil {
		return nil, err
	}
	if inv.UserID != userID {
		return nil, apperror.ErrNotFound
	}
	item := toInvoiceItem(*inv)
	return &item, nil
}

// CancelInvoice membatalkan tagihan pending milik pengguna (misal saat klik "Ganti Metode").
// Jika tagihan ternyata sudah lunas/berakhir, status aktual dikembalikan tanpa merusaknya.
func (s *billingService) CancelInvoice(ctx context.Context, userID, number string) (*dto.InvoiceItem, error) {
	trimmed := strings.TrimSpace(number)
	var (
		result     *model.Invoice
		auditEntry *AuditEntry
	)
	if err := s.runBillingTx(ctx, func(store BillingStore, _ couponLookup) error {
		var (
			inv *model.Invoice
			err error
		)
		if locker, ok := store.(invoiceForUpdateFinder); ok {
			inv, err = locker.FindInvoiceByNumberForUpdate(ctx, trimmed)
		} else {
			inv, err = store.FindInvoiceByNumber(ctx, trimmed)
		}
		if err != nil {
			return err
		}
		if inv.UserID != userID {
			return apperror.ErrNotFound
		}
		if inv.Status == model.InvoicePending {
			entry, err := s.voidPendingInvoiceWithStore(ctx, store, inv, model.InvoiceCancelled, s.now(), "user", "pengguna mengganti metode pembayaran")
			if err != nil {
				return err
			}
			auditEntry = entry
		}
		result = inv
		return nil
	}); err != nil {
		return nil, err
	}

	if auditEntry != nil {
		if err := s.audit.Record(ctx, *auditEntry); err != nil {
			return nil, err
		}
	}
	item := toInvoiceItem(*result)
	return &item, nil
}

const invoiceSyncCooldown = 3 * time.Second

func (s *billingService) allowGatewaySync(invoiceNumber string, now time.Time) bool {
	s.syncMu.Lock()
	defer s.syncMu.Unlock()
	if s.lastSync == nil {
		s.lastSync = make(map[string]time.Time)
	}
	if prev, ok := s.lastSync[invoiceNumber]; ok && now.Sub(prev) < invoiceSyncCooldown {
		return false
	}
	// Jaga ukuran map agar tetap kecil pada proses panjang.
	if len(s.lastSync) > 1000 {
		for k, ts := range s.lastSync {
			if now.Sub(ts) >= invoiceSyncCooldown*10 {
				delete(s.lastSync, k)
			}
		}
	}
	s.lastSync[invoiceNumber] = now
	return true
}

// SyncInvoiceStatus memeriksa status tagihan pending secara aktif ke gateway (Duitku/OxaPay)
// agar pembayaran terverifikasi seketika tanpa harus menunggu retry webhook.
func (s *billingService) SyncInvoiceStatus(ctx context.Context, userID, number string) (*dto.InvoiceItem, error) {
	trimmed := strings.TrimSpace(number)
	inv, err := s.store.FindInvoiceByNumber(ctx, trimmed)
	if err != nil {
		return nil, err
	}
	if inv.UserID != userID {
		return nil, apperror.ErrNotFound
	}
	if inv.Status != model.InvoicePending {
		item := toInvoiceItem(*inv)
		return &item, nil
	}

	now := s.now()
	if !s.allowGatewaySync(inv.Number, now) {
		item := toInvoiceItem(*inv)
		return &item, nil
	}

	rail := inv.Rail
	if rail == "" {
		rail = s.resolveRail(inv.PaymentMethod)
	}
	gw := s.gatewayForRail(rail)

	var (
		event   *payment.WebhookEvent
		rawBody []byte
	)
	switch g := gw.(type) {
	case *payment.Duitku:
		if g.Ready() {
			res, qErr := g.CheckTransactionStatus(ctx, inv.Number)
			if qErr != nil {
				slog.Warn("sync status duitku gagal", "invoice", inv.Number, "error", qErr.Error())
			} else if res != nil {
				mapped := g.MapStatus(res.StatusCode)
				if mapped == payment.StatusPaid || mapped == payment.StatusCancelled || mapped == payment.StatusExpired {
					amountIDR := parseFlexibleInt64(res.Amount)
					if amountIDR == 0 && mapped == payment.StatusPaid {
						amountIDR = inv.TotalIDR
					}
					txnID := strings.TrimSpace(res.Reference)
					if txnID == "" {
						txnID = strings.TrimSpace(inv.GatewayRef)
					}
					if txnID == "" {
						txnID = inv.Number
					}
					rawBody, _ = json.Marshal(res)
					event = &payment.WebhookEvent{
						TransactionID: txnID,
						InvoiceNumber: inv.Number,
						AmountIDR:     amountIDR,
						Currency:      "IDR",
						Status:        mapped,
						PaidAt:        now,
					}
				}
			}
		}
	case *payment.OxaPay:
		if g.Ready() && strings.TrimSpace(inv.GatewayRef) != "" {
			detail, qErr := g.TransactionDetail(ctx, inv.GatewayRef)
			if qErr != nil {
				slog.Warn("sync status oxapay gagal", "invoice", inv.Number, "error", qErr.Error())
			} else if detail != nil && (detail.OrderID == "" || detail.OrderID == inv.Number) {
				if detail.Status == payment.StatusPaid || detail.Status == payment.StatusCancelled || detail.Status == payment.StatusExpired {
					txnID := strings.TrimSpace(detail.TrackID)
					if txnID == "" {
						txnID = inv.GatewayRef
					}
					rawBody, _ = json.Marshal(detail)
					event = &payment.WebhookEvent{
						TransactionID:  txnID,
						InvoiceNumber:  inv.Number,
						AmountUSDCents: detail.AmountUSDCents,
						Currency:       detail.Currency,
						Status:         detail.Status,
						PaidAt:         now,
					}
				}
			}
		}
	}

	if event != nil {
		if err := s.processGatewayEvent(ctx, rail, gw.Name(), event, rawBody); err != nil {
			slog.Warn("memproses hasil sync gateway gagal", "invoice", inv.Number, "error", err.Error())
		}
	}

	latest, err := s.store.FindInvoiceByNumber(ctx, trimmed)
	if err != nil {
		return nil, err
	}
	item := toInvoiceItem(*latest)
	return &item, nil
}

func parseFlexibleInt64(raw string) int64 {
	clean := strings.TrimSpace(raw)
	if clean == "" {
		return 0
	}
	if i, err := strconv.ParseInt(clean, 10, 64); err == nil {
		return i
	}
	if f, err := strconv.ParseFloat(clean, 64); err == nil {
		return int64(f)
	}
	return 0
}

func (s *billingService) PaymentMethods(ctx context.Context, amountUSDCents int64) ([]payment.PaymentMethodOption, error) {
	if amountUSDCents <= 0 {
		amountUSDCents = 300
	}
	amountIDR := amountUSDCents * 165
	if s.fx != nil {
		if q, err := s.fx.USDToIDR(ctx); err == nil && q.Rate > 0 {
			amountIDR = fx.ConvertUSDCentsToIDR(amountUSDCents, q.Rate, 500)
		}
	}
	var (
		methods []payment.PaymentMethodOption
		err     error
	)
	if s.registry != nil {
		methods, err = s.registry.ListPaymentMethods(ctx, amountIDR)
	} else if lister, ok := s.gateway.(payment.MethodLister); ok {
		methods, err = lister.ListPaymentMethods(ctx, amountIDR)
	} else {
		return []payment.PaymentMethodOption{}, nil
	}
	if err != nil || !s.blockSandboxCheckout {
		return methods, err
	}
	filtered := make([]payment.PaymentMethodOption, 0, len(methods))
	for _, m := range methods {
		rail := m.Rail
		if rail == "" {
			rail = payment.ResolveRail(m.Code)
		}
		if isGatewaySandbox(s.gatewayForRail(rail)) {
			continue
		}
		filtered = append(filtered, m)
	}
	return filtered, nil
}

func toInvoiceItem(row model.Invoice) dto.InvoiceItem {
	var periodStart, periodEnd *dto.TimePair
	if !row.PeriodStart.IsZero() {
		ps := dto.NewTimePair(row.PeriodStart)
		periodStart = &ps
	}
	if !row.PeriodEnd.IsZero() {
		pe := dto.NewTimePair(row.PeriodEnd)
		periodEnd = &pe
	}
	return dto.InvoiceItem{
		ID: row.ID, Number: row.Number, PlanCode: row.PlanCode,
		BillingAction: row.BillingAction, ReplacedPlanCode: row.ReplacedPlanCode,
		Rail: row.Rail, PayableCurrency: row.PayableCurrency,
		AmountUSDCents: row.AmountUSDCents, ProrationUSDCents: row.ProrationUSDCents,
		DiscountUSDCents: row.DiscountUSDCents,
		CreditUSDCents:   row.CreditUSDCents, TotalUSDCents: row.TotalUSDCents,
		FXRate: row.FXRate, TotalIDR: row.TotalIDR, FeeIDR: row.FeeIDR,
		Status: row.Status, CouponCode: row.CouponCode,
		Gateway: row.Gateway, GatewayRef: row.GatewayRef,
		PaymentMethod: row.PaymentMethod, PaymentURL: row.PaymentURL,
		VANumber: row.VANumber, QRString: row.QRString,
		PeriodStart: periodStart, PeriodEnd: periodEnd,
		CreatedAt: dto.NewTimePair(row.CreatedAt), PaidAt: dto.NewTimePairPtr(row.PaidAt),
		ExpiresAt: dto.NewTimePair(row.ExpiresAt),
	}
}

func truncateRaw(body []byte) string {
	const max = 4000
	if len(body) <= max {
		return string(body)
	}
	return string(body[:max])
}

// BillingSweeper menjalankan pekerjaan harian masa tenggang secara berkala.
//
// Tanpa ini, tier kedaluwarsa tidak pernah turun: user tetap Plus selamanya
// sampai ada admin yang mengubahnya manual (plans/08 §4).
type BillingSweeper struct {
	service BillingService
	logger  *slog.Logger
}

// NewBillingSweeper merangkai penyapu langganan.
func NewBillingSweeper(svc BillingService, logger *slog.Logger) *BillingSweeper {
	return &BillingSweeper{service: svc, logger: logger}
}

// Run menyapu sekali saat mulai, lalu setiap interval sampai konteks selesai.
func (b *BillingSweeper) Run(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = time.Hour
	}
	b.sweep(ctx)

	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			b.sweep(ctx)
		}
	}
}

func (b *BillingSweeper) sweep(ctx context.Context) {
	affected, err := b.service.RunGraceSweep(ctx)
	if err != nil {
		b.logger.Error("sapu masa tenggang gagal", "error", err.Error())
		return
	}
	if affected > 0 {
		b.logger.Info("masa tenggang diperbarui", "changed", affected)
	}
}
