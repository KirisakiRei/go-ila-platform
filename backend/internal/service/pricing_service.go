package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"ila/backend/internal/discord"
	"ila/backend/internal/dto"
	"ila/backend/internal/fx"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/emailguard"
)

// PricingService menghitung harga akhir: subtotal → kupon → kredit → pagar.
// Seluruh aturan diskon ada di sini agar invoice, tampilan, dan laporan
// memakai perhitungan yang sama (plans/14 §3.2).
type PricingService interface {
	Quote(ctx context.Context, userID, planCode, couponCode string, useCredit bool) (*dto.PriceQuote, error)
	Plans(ctx context.Context) ([]dto.PublicPlan, error)
	PlansForUser(ctx context.Context, userID string) ([]dto.PublicPlan, error)
	AllPlans(ctx context.Context) ([]dto.PublicPlan, error)
}

// PricingStore adalah data yang dibutuhkan perhitungan harga.
type PricingStore interface {
	ListPlans(ctx context.Context) ([]model.Plan, error)
	FindPlan(ctx context.Context, code string) (*model.Plan, error)
	FeaturesOfPlan(ctx context.Context, code string) (map[string]string, error)
	ActiveOverride(ctx context.Context, planCode string, at time.Time) (*model.PriceOverride, error)
	FindGuard(ctx context.Context, planCode string) (*model.PricingGuard, error)
	FindCouponByCode(ctx context.Context, code string) (*model.Coupon, error)
	CountRedemptions(ctx context.Context, couponID string) (int64, error)
	CountUserRedemptions(ctx context.Context, couponID, userID string) (int64, error)
	CountUserInvoices(ctx context.Context, userID string) (int64, error)
	CreditBalance(ctx context.Context, userID string) (int64, error)
}

// PricingSubscriptionReader membaca langganan aktif dan invoice lunas terakhir
// untuk menghitung prorata upgrade (Opsi A) dan jadwal downgrade akhir periode.
type PricingSubscriptionReader interface {
	ActiveSubscription(ctx context.Context, userID string) (*model.SubscriptionRecord, error)
	LastPaidInvoice(ctx context.Context, userID, planCode string) (*model.Invoice, error)
}

// PricingUserReader membaca profil user untuk mengecek eligibilitas voucher.
type PricingUserReader interface {
	FindByID(ctx context.Context, id string) (*model.User, error)
}

// PricingDiscordChecker mengecek keanggotaan server Discord & tautan undangan server.
type PricingDiscordChecker interface {
	CheckMember(ctx context.Context, discordUserID string, forceRefresh bool) (bool, error)
	ServerInviteURL(ctx context.Context) string
}

type pricingPromoStore interface {
	ListPublicPromoCoupons(ctx context.Context, at time.Time) ([]model.Coupon, error)
}

type pricingDiscordRedemptionStore interface {
	CountDiscordRedemptions(ctx context.Context, couponID, discordUserID string) (int64, error)
	HasFreePromoRedemption(ctx context.Context, userID, discordUserID string) (bool, error)
}

// MinGatewayCheckoutUSDCents adalah lantai minimum ($1 = 100 cents) untuk
// tagihan berbayar setelah prorata agar selalu diterima seluruh channel pembayaran.
const MinGatewayCheckoutUSDCents int64 = 100

type pricingService struct {
	store        PricingStore
	fx           fx.RateProvider
	subs         PricingSubscriptionReader
	users        PricingUserReader
	discord      PricingDiscordChecker
	ila3UnderDev func(ctx context.Context) bool
	now          func() time.Time
}

// NewPricingService merangkai perhitungan harga.
func NewPricingService(store PricingStore) PricingService {
	return &pricingService{store: store, now: func() time.Time { return time.Now().UTC() }}
}

// SetFXProvider memasang penyedia kurs USD->IDR untuk estimasi tampilan.
func (s *pricingService) SetFXProvider(provider fx.RateProvider) {
	s.fx = provider
}

// SetPricingFX memasang penyedia kurs ke PricingService melalui interface kecil.
func SetPricingFX(p PricingService, provider fx.RateProvider) {
	if setter, ok := p.(interface{ SetFXProvider(fx.RateProvider) }); ok {
		setter.SetFXProvider(provider)
	}
}

// SetPricingSubscriptionReader memasang pembaca langganan untuk kalkulasi prorata
// upgrade (Opsi A) dan aturan downgrade akhir periode.
func SetPricingSubscriptionReader(p PricingService, reader PricingSubscriptionReader) {
	if impl, ok := p.(*pricingService); ok {
		impl.subs = reader
	}
}

// SetPricingILA3UnderDev memasang pembaca flag ILA3_UNDER_DEVELOPMENT agar
// badge ILA 3.0 Segera di katalog paket selalu sinkron dengan toggle admin.
func SetPricingILA3UnderDev(p PricingService, fn func(ctx context.Context) bool) {
	if impl, ok := p.(*pricingService); ok {
		impl.ila3UnderDev = fn
	}
}

// SetPricingUserReader memasang pembaca user untuk validasi syarat voucher.
func SetPricingUserReader(p PricingService, reader PricingUserReader) {
	if impl, ok := p.(*pricingService); ok {
		impl.users = reader
	}
}

// SetPricingDiscordChecker memasang pemeriksa anggota server Discord untuk voucher promo.
func SetPricingDiscordChecker(p PricingService, checker PricingDiscordChecker) {
	if impl, ok := p.(*pricingService); ok {
		impl.discord = checker
	}
}

// Quote menghitung harga satu paket untuk satu pengguna.
func (s *pricingService) Quote(ctx context.Context, userID, planCode, couponCode string, useCredit bool) (*dto.PriceQuote, error) {
	plan, err := s.store.FindPlan(ctx, planCode)
	if err != nil {
		return nil, err
	}
	if !plan.IsActive {
		return nil, validation("paket ini sedang tidak dijual")
	}
	if !plan.IsPublic {
		return nil, validation("paket ini khusus undangan dan tidak dapat dibeli secara publik")
	}

	now := s.now()
	subtotal := plan.PriceUSDCents
	overrideLabel := ""
	if override, err := s.store.ActiveOverride(ctx, plan.Code, now); err == nil && override != nil {
		subtotal = override.PriceUSDCents
		overrideLabel = override.Label
	}

	quote := &dto.PriceQuote{
		PlanCode:         plan.Code,
		PlanName:         plan.Name,
		BillingAction:    model.BillingActionNew,
		SubtotalUSDCents: subtotal,
		TotalUSDCents:    subtotal,
		CanCheckout:      true,
		Promo:            overrideLabel,
	}

	effStart := now
	effEnd := now.AddDate(0, 1, 0)

	if s.subs != nil && userID != "" {
		if sub, subErr := s.subs.ActiveSubscription(ctx, userID); subErr == nil && sub != nil && sub.PlanCode != "" && sub.PlanCode != model.TierFree {
			curRank := model.TierRank(sub.PlanCode)
			tgtRank := model.TierRank(plan.Code)
			stillActive := sub.Status == model.SubStatusActive && sub.CurrentPeriodEnd.After(now)

			switch {
			case stillActive && sub.PlanCode == plan.Code:
				quote.BillingAction = model.BillingActionRenew
				quote.CurrentPlanCode = sub.PlanCode
				effStart = sub.CurrentPeriodEnd
				effEnd = effStart.AddDate(0, 1, 0)
				// Perpanjangan paket yang sama hanya dibuka mulai H-7 sebelum berakhir
				// agar pengguna tidak salah bayar dobel atau menumpuk periode di awal.
				const renewalWindow = 7 * 24 * time.Hour
				if sub.CurrentPeriodEnd.Sub(now) > renewalWindow {
					quote.CanCheckout = false
					opensAt := sub.CurrentPeriodEnd.Add(-renewalWindow)
					tpOpen := dto.NewTimePair(opensAt)
					quote.RenewalOpensAt = &tpOpen
					quote.RenewalBlockedReason = "Paket Anda masih aktif. Perpanjangan dibuka mulai 7 hari sebelum masa aktif berakhir."
				}

			case stillActive && tgtRank > curRank:
				quote.BillingAction = model.BillingActionUpgrade
				quote.CurrentPlanCode = sub.PlanCode
				effStart = now
				effEnd = now.AddDate(0, 1, 0)

				// Prorata berbasis harga efektif yang benar-benar dibayar agar
				// pemakai kupon besar tidak bisa arbitrase sisa hari.
				var effectivePaid int64
				if curPlan, pErr := s.store.FindPlan(ctx, sub.PlanCode); pErr == nil && curPlan != nil {
					effectivePaid = curPlan.PriceUSDCents
				}
				if lastInv, invErr := s.subs.LastPaidInvoice(ctx, userID, sub.PlanCode); invErr == nil && lastInv != nil {
					paidEff := lastInv.AmountUSDCents - lastInv.DiscountUSDCents
					if lastInv.AmountUSDCents == 0 && lastInv.TotalUSDCents > 0 {
						paidEff = lastInv.TotalUSDCents
					}
					if paidEff < 0 {
						paidEff = 0
					}
					if effectivePaid == 0 || paidEff < effectivePaid {
						effectivePaid = paidEff
					}
				}
				totalSec := sub.CurrentPeriodEnd.Sub(sub.CurrentPeriodStart).Seconds()
				remSec := sub.CurrentPeriodEnd.Sub(now).Seconds()
				if effectivePaid > 0 && totalSec > 0 && remSec > 0 {
					proration := int64((float64(effectivePaid) * remSec) / totalSec)
					if proration > effectivePaid {
						proration = effectivePaid
					}
					if proration > subtotal {
						proration = subtotal
					}
					if proration > 0 {
						quote.ProrationUSDCents = proration
					}
				}

			case stillActive && tgtRank < curRank:
				if strings.TrimSpace(couponCode) != "" {
					return nil, validation("kode voucher tidak dapat digunakan untuk downgrade paket")
				}
				quote.BillingAction = "downgrade"
				quote.CurrentPlanCode = sub.PlanCode
				quote.CanCheckout = false
				quote.RequiresScheduleDowngrade = true
				quote.DowngradeNoCoupon = true
				effStart = sub.CurrentPeriodEnd
				effEnd = effStart.AddDate(0, 1, 0)

			case !stillActive && (sub.ScheduledPlanCode == plan.Code || tgtRank < curRank):
				if strings.TrimSpace(couponCode) != "" {
					return nil, validation("kode voucher tidak dapat digunakan untuk pembayaran downgrade paket")
				}
				quote.BillingAction = model.BillingActionDowngradeRenewal
				quote.CurrentPlanCode = sub.PlanCode
				quote.DowngradeNoCoupon = true
				effStart = now
				effEnd = now.AddDate(0, 1, 0)
			}
		}
	}

	tpStart := dto.NewTimePair(effStart)
	tpEnd := dto.NewTimePair(effEnd)
	quote.EffectivePeriodStart = &tpStart
	quote.EffectivePeriodEnd = &tpEnd

	if quote.RequiresScheduleDowngrade {
		if s.fx != nil && quote.TotalUSDCents > 0 {
			if q, err := s.fx.USDToIDR(ctx); err == nil && q.Rate > 0 {
				quote.FXRate = q.Rate
				quote.EstimatedIDR = fx.ConvertUSDCentsToIDR(quote.TotalUSDCents, q.Rate, 500)
			}
		}
		return quote, nil
	}

	allowFreeCoupon := false
	if strings.TrimSpace(couponCode) != "" {
		discount, err := s.evaluateCoupon(ctx, userID, plan, subtotal, couponCode, now)
		if err != nil {
			return nil, err
		}
		quote.CouponCode = discount.Code
		quote.CouponLabel = discount.Label
		quote.DiscountUSDCents = discount.Amount
		quote.AllowFreeCheckout = discount.AllowFreeCheckout
		quote.CouponEligibility = discount.Eligibility
		allowFreeCoupon = discount.AllowFreeCheckout
		if discount.Eligibility != nil && !discount.Eligibility.Eligible {
			quote.CanCheckout = false
		}
	}

	if useCredit {
		balance, err := s.store.CreditBalance(ctx, userID)
		if err != nil {
			balance = 0
		}
		usable := balance
		remaining := subtotal - quote.DiscountUSDCents - quote.ProrationUSDCents
		if remaining < 0 {
			remaining = 0
		}
		if usable > remaining-1 {
			// Kredit tidak boleh membuat total nol: total $0 hanya sah bila
			// paketnya memang gratis atau tertutup prorata penuh.
			usable = remaining - 1
		}
		if usable < 0 {
			usable = 0
		}
		quote.CreditUsedUSDCents = usable
	}

	quote.TotalUSDCents = subtotal - quote.DiscountUSDCents - quote.ProrationUSDCents - quote.CreditUsedUSDCents
	if quote.TotalUSDCents < 0 {
		quote.TotalUSDCents = 0
	}

	// Pagar terakhir: total tidak boleh di bawah batas yang ditetapkan admin,
	// kecuali kupon secara eksplisit diberi izin checkout gratis ($0) oleh admin.
	if !allowFreeCoupon {
		guard, guardErr := s.store.FindGuard(ctx, plan.Code)
		if guardErr != nil {
			return nil, guardErr
		}
		if guard == nil {
			if plan.PriceUSDCents > 0 || subtotal > 0 {
				return nil, validation("batas harga minimum paket ini belum ditetapkan admin")
			}
		} else {
			checkedTotal := quote.TotalUSDCents
			if quote.BillingAction == model.BillingActionUpgrade && quote.ProrationUSDCents > 0 {
				checkedTotal = subtotal - quote.DiscountUSDCents
			}
			if checkedTotal < guard.MinPriceUSDCents {
				return nil, validation("total setelah diskon berada di bawah batas harga yang diizinkan")
			}
		}
	}

	// Safety floor gateway: tagihan upgrade berbayar di antara $0.01-$0.99
	// dibulatkan ke $1 agar selalu diterima seluruh channel pembayaran.
	if quote.BillingAction == model.BillingActionUpgrade && quote.TotalUSDCents > 0 && quote.TotalUSDCents < MinGatewayCheckoutUSDCents {
		quote.TotalUSDCents = MinGatewayCheckoutUSDCents
		quote.MinFloorApplied = true
	}

	if quote.TotalUSDCents < 0 {
		return nil, validation("total tidak boleh negatif")
	}
	if s.fx != nil && quote.TotalUSDCents > 0 {
		if q, err := s.fx.USDToIDR(ctx); err == nil && q.Rate > 0 {
			quote.FXRate = q.Rate
			quote.EstimatedIDR = fx.ConvertUSDCentsToIDR(quote.TotalUSDCents, q.Rate, 500)
		}
	}
	return quote, nil
}

// couponResult adalah hasil perhitungan satu kupon.
type couponResult struct {
	Code              string
	Label             string
	Amount            int64
	AllowFreeCheckout bool
	Eligibility       *dto.CouponEligibility
}

// evaluateCoupon menjalankan urutan pemeriksaan sesuai plans/14 §4.3.
func (s *pricingService) evaluateCoupon(ctx context.Context, userID string, plan *model.Plan, subtotal int64, code string, now time.Time) (*couponResult, error) {
	normalized := strings.ToUpper(strings.TrimSpace(code))
	coupon, err := s.store.FindCouponByCode(ctx, normalized)
	if err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return nil, validation("kode kupon tidak valid")
		}
		return nil, err
	}
	if !coupon.IsActive {
		return nil, validation("kode kupon tidak valid")
	}
	if now.Before(coupon.StartsAt) {
		return nil, validation("kode kupon belum berlaku")
	}
	if now.After(coupon.EndsAt) {
		return nil, validation("kode kupon sudah kedaluwarsa")
	}
	if !planAllowed(coupon.AppliesToPlans, plan.Code) {
		return nil, validation("kode kupon tidak berlaku untuk paket ini")
	}

	if coupon.MaxRedemptions > 0 {
		total, err := s.store.CountRedemptions(ctx, coupon.ID)
		if err != nil {
			return nil, err
		}
		if total >= int64(coupon.MaxRedemptions) {
			return nil, validation("kode kupon sudah habis")
		}
	}

	if coupon.MaxPerUser > 0 {
		used, err := s.store.CountUserRedemptions(ctx, coupon.ID, userID)
		if err != nil {
			return nil, err
		}
		if used >= int64(coupon.MaxPerUser) {
			return nil, validation("anda sudah memakai kode kupon ini")
		}
	}

	if coupon.FirstPurchaseOnly {
		invoices, err := s.store.CountUserInvoices(ctx, userID)
		if err != nil {
			return nil, err
		}
		if invoices > 0 {
			return nil, validation("kode kupon khusus pembelian pertama")
		}
	}

	if subtotal < coupon.MinAmountUSDCents {
		return nil, validation("minimal transaksi belum terpenuhi untuk kode ini")
	}

	// Kupon di atas 100% akan membuat total negatif. Ditolak di service juga,
	// tidak cukup mengandalkan CHECK constraint di database.
	if coupon.DiscountType == model.DiscountPercent && coupon.DiscountValue > 100 {
		return nil, validation("kode kupon tidak valid")
	}

	amount := int64(0)
	switch coupon.DiscountType {
	case model.DiscountPercent:
		amount = subtotal * coupon.DiscountValue / 100
		if coupon.MaxDiscountUSDCents != nil && amount > *coupon.MaxDiscountUSDCents {
			amount = *coupon.MaxDiscountUSDCents
		}
	case model.DiscountFixed:
		amount = coupon.DiscountValue
	default:
		return nil, validation("jenis potongan kupon tidak dikenal")
	}

	// Potongan tidak boleh menghabiskan seluruh subtotal kecuali kupon
	// secara eksplisit diizinkan checkout gratis ($0).
	if coupon.AllowFreeCheckout {
		if amount > subtotal {
			amount = subtotal
		}
	} else if amount >= subtotal {
		amount = subtotal - 1
	}
	if amount < 0 {
		amount = 0
	}

	eligibility, err := s.evaluateCouponEligibility(ctx, userID, coupon, now)
	if err != nil {
		return nil, err
	}

	return &couponResult{
		Code:              coupon.Code,
		Label:             coupon.Description,
		Amount:            amount,
		AllowFreeCheckout: coupon.AllowFreeCheckout,
		Eligibility:       eligibility,
	}, nil
}

func (s *pricingService) evaluateCouponEligibility(ctx context.Context, userID string, coupon *model.Coupon, now time.Time) (*dto.CouponEligibility, error) {
	needsCheck := coupon.RequireVerifiedEmail ||
		coupon.RequireDiscordLink ||
		coupon.RequireDiscordMember ||
		coupon.MinDiscordAgeDays > 0 ||
		coupon.PreventRepeatFreePromo ||
		coupon.AllowFreeCheckout
	if !needsCheck {
		return nil, nil
	}

	var user *model.User
	if s.users != nil && userID != "" {
		u, err := s.users.FindByID(ctx, userID)
		if err != nil {
			return nil, err
		}
		user = u
	}

	elig := &dto.CouponEligibility{
		Eligible: true,
		Checks:   make([]dto.CouponEligibilityCheck, 0, 4),
	}
	if s.discord != nil {
		elig.ServerInviteURL = s.discord.ServerInviteURL(ctx)
	}
	addCheck := func(key, label string, passed bool, detail, blockMsg string) {
		elig.Checks = append(elig.Checks, dto.CouponEligibilityCheck{
			Key:    key,
			Label:  label,
			Passed: passed,
			Detail: detail,
		})
		if !passed {
			elig.Eligible = false
			if elig.BlockingReason == "" {
				elig.BlockingReason = blockMsg
			}
		}
	}

	if coupon.AllowFreeCheckout && user != nil && !isFreeTier(user.Tier) {
		addCheck(
			"free_tier_only",
			"Khusus pengguna paket Free",
			false,
			"Akun Anda sudah berada pada paket berbayar atau Pioneer",
			"Promo akses gratis ini hanya berlaku untuk akun dengan paket Free.",
		)
	}

	if coupon.RequireVerifiedEmail || coupon.AllowFreeCheckout {
		emailOK := user != nil && user.EmailVerifiedAt != nil
		emailDetail := "Email sudah terverifikasi"
		if !emailOK {
			emailDetail = "Verifikasi alamat email Anda terlebih dahulu"
		}
		addCheck(
			"email_verified",
			"Email terverifikasi",
			emailOK,
			emailDetail,
			"Verifikasi alamat email Anda terlebih dahulu sebelum mengklaim promo ini.",
		)
	}

	if coupon.AllowFreeCheckout && user != nil && emailguard.IsDisposable(user.Email) {
		addCheck(
			"email_domain",
			"Alamat email pribadi aktif",
			false,
			"Layanan email sementara tidak memenuhi syarat promo gratis",
			"Gunakan alamat email pribadi yang aktif, bukan layanan email sementara.",
		)
	}

	discordID := ""
	if user != nil && user.DiscordUserID != nil {
		discordID = strings.TrimSpace(*user.DiscordUserID)
		if discordID != "" {
			elig.DiscordLinked = true
			elig.DiscordUsername = user.DiscordUsername
			if age, err := discord.SnowflakeAgeDays(discordID, now); err == nil {
				elig.DiscordAgeDays = age
			}
		}
	}

	requireDiscord := coupon.RequireDiscordLink || coupon.RequireDiscordMember || coupon.MinDiscordAgeDays > 0
	if requireDiscord {
		linkDetail := "Belum ada akun Discord yang tertaut"
		if elig.DiscordLinked {
			linkDetail = "Tertaut sebagai " + elig.DiscordUsername
		}
		addCheck(
			"discord_linked",
			"Tautkan akun Discord",
			elig.DiscordLinked,
			linkDetail,
			"Tautkan akun Discord Anda terlebih dahulu untuk memakai voucher promo ini.",
		)

		if coupon.MinDiscordAgeDays > 0 {
			ageOK := elig.DiscordLinked && elig.DiscordAgeDays >= coupon.MinDiscordAgeDays
			ageDetail := fmt.Sprintf("Minimal usia akun %d hari", coupon.MinDiscordAgeDays)
			if elig.DiscordLinked {
				ageDetail = fmt.Sprintf("Usia akun Anda %d hari (minimal %d hari)", elig.DiscordAgeDays, coupon.MinDiscordAgeDays)
			}
			addCheck(
				"discord_age",
				fmt.Sprintf("Usia akun Discord minimal %d hari", coupon.MinDiscordAgeDays),
				ageOK,
				ageDetail,
				fmt.Sprintf("Akun Discord harus berusia minimal %d hari untuk mengklaim promo ini.", coupon.MinDiscordAgeDays),
			)
		}

		if coupon.RequireDiscordMember {
			isMember := false
			if elig.DiscordLinked && s.discord != nil {
				if ok, err := s.discord.CheckMember(ctx, discordID, false); err == nil {
					isMember = ok
				}
			}
			elig.DiscordMember = isMember
			memberDetail := "Belum bergabung di server Discord komunitas"
			if isMember {
				memberDetail = "Terverifikasi sebagai anggota server Discord"
			}
			addCheck(
				"discord_member",
				"Anggota server Discord komunitas",
				isMember,
				memberDetail,
				"Bergabunglah ke server Discord komunitas kami terlebih dahulu, lalu tekan Cek Ulang.",
			)
		}
	}

	if redStore, ok := s.store.(pricingDiscordRedemptionStore); ok {
		if discordID != "" {
			if usedByDiscord, err := redStore.CountDiscordRedemptions(ctx, coupon.ID, discordID); err == nil && usedByDiscord > 0 {
				addCheck(
					"discord_unique",
					"Satu klaim per akun Discord",
					false,
					"Akun Discord ini sudah pernah memakai voucher ini",
					"Akun Discord ini sudah pernah dipakai untuk mengklaim voucher ini.",
				)
			}
		}
		if coupon.PreventRepeatFreePromo && userID != "" {
			if hasFree, err := redStore.HasFreePromoRedemption(ctx, userID, discordID); err == nil && hasFree {
				addCheck(
					"free_promo_once",
					"Belum pernah klaim promo gratis sebelumnya",
					false,
					"Akun ini sudah pernah mendapatkan promo gratis sebelumnya",
					"Promo gratis hanya berlaku satu kali per pengguna dan akun Discord.",
				)
			}
		}
	}

	return elig, nil
}

// planAllowed memeriksa daftar paket; kosong berarti semua paket.
func planAllowed(list, planCode string) bool {
	list = strings.TrimSpace(list)
	if list == "" {
		return true
	}
	for _, item := range strings.Split(list, ",") {
		if strings.EqualFold(strings.TrimSpace(item), planCode) {
			return true
		}
	}
	return false
}

// Plans menampilkan paket publik (is_public=true) beserta fiturnya.
func (s *pricingService) Plans(ctx context.Context) ([]dto.PublicPlan, error) {
	return s.listPlans(ctx, true)
}

func isFreeTier(tier string) bool {
	t := strings.ToLower(strings.TrimSpace(tier))
	return t == "" || t == model.TierFree
}

// PlansForUser menampilkan paket publik untuk pengguna yang sedang login.
// Promo voucher hanya ditampilkan kepada pengguna paket Free; pengguna dengan
// paket Basic, Plus, Pro, atau Pioneer tidak menerima promo kartu paket.
func (s *pricingService) PlansForUser(ctx context.Context, userID string) ([]dto.PublicPlan, error) {
	plans, err := s.listPlans(ctx, true)
	if err != nil {
		return nil, err
	}
	if s.users != nil && strings.TrimSpace(userID) != "" {
		user, uerr := s.users.FindByID(ctx, userID)
		if uerr == nil && user != nil && !isFreeTier(user.Tier) {
			for i := range plans {
				plans[i].ActivePromo = nil
			}
		}
	}
	return plans, nil
}

// AllPlans menampilkan seluruh paket termasuk paket privat (seperti pioneer)
// untuk panel admin.
func (s *pricingService) AllPlans(ctx context.Context) ([]dto.PublicPlan, error) {
	return s.listPlans(ctx, false)
}

func (s *pricingService) listPlans(ctx context.Context, publicOnly bool) ([]dto.PublicPlan, error) {
	plans, err := s.store.ListPlans(ctx)
	if err != nil {
		return nil, err
	}

	now := s.now()
	var fxRate float64
	if s.fx != nil {
		if q, err := s.fx.USDToIDR(ctx); err == nil && q.Rate > 0 {
			fxRate = q.Rate
		}
	}

	var publicPromos []model.Coupon
	promoUsed := make(map[string]int64)
	if promoStore, ok := s.store.(pricingPromoStore); ok {
		if promos, err := promoStore.ListPublicPromoCoupons(ctx, now); err == nil {
			for _, c := range promos {
				used, uErr := s.store.CountRedemptions(ctx, c.ID)
				if uErr != nil {
					continue
				}
				if c.MaxRedemptions > 0 && used >= int64(c.MaxRedemptions) {
					continue
				}
				publicPromos = append(publicPromos, c)
				promoUsed[c.ID] = used
			}
		}
	}

	out := make([]dto.PublicPlan, 0, len(plans))
	for _, plan := range plans {
		if publicOnly && !plan.IsPublic {
			continue
		}
		features, err := s.store.FeaturesOfPlan(ctx, plan.Code)
		if err != nil {
			return nil, err
		}
		price := plan.PriceUSDCents
		label := ""
		if override, err := s.store.ActiveOverride(ctx, plan.Code, now); err == nil && override != nil {
			price = override.PriceUSDCents
			label = override.Label
		}
		estimatedIDR := int64(0)
		if fxRate > 0 && price > 0 {
			estimatedIDR = fx.ConvertUSDCentsToIDR(price, fxRate, 500)
		}
		compareAtIDR := int64(0)
		if fxRate > 0 && plan.CompareAtUSDCents > price {
			compareAtIDR = fx.ConvertUSDCentsToIDR(plan.CompareAtUSDCents, fxRate, 500)
		}
		ila3ComingSoon := strings.EqualFold(features[model.FeatureILA3Status], "coming_soon")
		if model.TierAllowsILA3(plan.Code) && plan.Code != model.TierPioneer && s.ila3UnderDev != nil && s.ila3UnderDev(ctx) {
			ila3ComingSoon = true
		}
		var activePromo *dto.PublicPlanPromo
		if price > 0 {
			for _, c := range publicPromos {
				if !planAllowed(c.AppliesToPlans, plan.Code) {
					continue
				}
				disc := int64(0)
				if c.DiscountType == model.DiscountPercent {
					disc = price * c.DiscountValue / 100
					if c.MaxDiscountUSDCents != nil && disc > *c.MaxDiscountUSDCents {
						disc = *c.MaxDiscountUSDCents
					}
				} else if c.DiscountType == model.DiscountFixed {
					disc = c.DiscountValue
				}
				if c.AllowFreeCheckout {
					if disc > price {
						disc = price
					}
				} else if disc >= price {
					disc = price - 1
				}
				if disc < 0 {
					disc = 0
				}
				promoPrice := price - disc
				remaining := 0
				if c.MaxRedemptions > 0 {
					rem := int64(c.MaxRedemptions) - promoUsed[c.ID]
					if rem > 0 {
						remaining = int(rem)
					}
				}
				badge := strings.TrimSpace(c.PromoBadge)
				if badge == "" {
					badge = "Promo"
				}
				activePromo = &dto.PublicPlanPromo{
					Code:                 c.Code,
					Badge:                badge,
					Description:          c.Description,
					DiscountType:         c.DiscountType,
					DiscountValue:        c.DiscountValue,
					PromoPriceUSDCents:   promoPrice,
					AllowFreeCheckout:    c.AllowFreeCheckout,
					MaxRedemptions:       c.MaxRedemptions,
					RemainingQuota:       remaining,
					EndsAt:               dto.NewTimePair(c.EndsAt),
					RequireDiscordLink:   c.RequireDiscordLink,
					RequireDiscordMember: c.RequireDiscordMember,
					MinDiscordAgeDays:    c.MinDiscordAgeDays,
				}
				break
			}
		}
		out = append(out, dto.PublicPlan{
			Code:                  plan.Code,
			Name:                  plan.Name,
			Description:           plan.Description,
			PriceUSDCents:         price,
			CompareAtUSDCents:     plan.CompareAtUSDCents,
			CompareAtEstimatedIDR: compareAtIDR,
			DiscountPercent:       model.ComputeDiscountPercent(plan.CompareAtUSDCents, price),
			FXRate:                fxRate,
			EstimatedIDR:          estimatedIDR,
			Interval:              plan.Interval,
			Promo:                 label,
			ActivePromo:           activePromo,
			Features:              features,
			ILA3ComingSoon:        ila3ComingSoon,
			Active:                plan.IsActive,
			IsPublic:              plan.IsPublic,
		})
	}
	return out, nil
}
