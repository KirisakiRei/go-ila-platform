package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/fx"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

// PricingService menghitung harga akhir: subtotal → kupon → kredit → pagar.
// Seluruh aturan diskon ada di sini agar invoice, tampilan, dan laporan
// memakai perhitungan yang sama (plans/14 §3.2).
type PricingService interface {
	Quote(ctx context.Context, userID, planCode, couponCode string, useCredit bool) (*dto.PriceQuote, error)
	Plans(ctx context.Context) ([]dto.PublicPlan, error)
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

// MinGatewayCheckoutUSDCents adalah lantai minimum ($1 = 100 cents) untuk
// tagihan berbayar setelah prorata agar selalu diterima seluruh channel pembayaran.
const MinGatewayCheckoutUSDCents int64 = 100

type pricingService struct {
	store        PricingStore
	fx           fx.RateProvider
	subs         PricingSubscriptionReader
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

	if strings.TrimSpace(couponCode) != "" {
		discount, err := s.evaluateCoupon(ctx, userID, plan, subtotal, couponCode, now)
		if err != nil {
			return nil, err
		}
		quote.CouponCode = discount.Code
		quote.CouponLabel = discount.Label
		quote.DiscountUSDCents = discount.Amount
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

	// Pagar terakhir: total tidak boleh di bawah batas yang ditetapkan admin.
	// Pada upgrade prorata, pagar memeriksa harga paket setelah diskon kupon
	// (sebelum prorata) agar sisa hak yang sudah dibayar user tetap dihormati.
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
	Code   string
	Label  string
	Amount int64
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

	// Potongan tidak boleh menghabiskan seluruh subtotal.
	if amount >= subtotal {
		amount = subtotal - 1
	}
	if amount < 0 {
		amount = 0
	}

	return &couponResult{Code: coupon.Code, Label: coupon.Description, Amount: amount}, nil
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
		if model.TierAllowsILA3(plan.Code) && s.ila3UnderDev != nil && s.ila3UnderDev(ctx) {
			ila3ComingSoon = true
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
			Features:              features,
			ILA3ComingSoon:        ila3ComingSoon,
			Active:                plan.IsActive,
			IsPublic:              plan.IsPublic,
		})
	}
	return out, nil
}
