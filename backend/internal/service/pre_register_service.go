package service

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/settings"
	"ila/backend/pkg/apperror"
)

// PreRegisterUserReader membaca data pengguna yang dibutuhkan Pre-Launch Lobby.
type PreRegisterUserReader interface {
	FindByID(ctx context.Context, id string) (*model.User, error)
}

// PreRegisterStore membaca kupon, jumlah pemakaian, dan langganan aktif pengguna.
type PreRegisterStore interface {
	FindCouponByCode(ctx context.Context, code string) (*model.Coupon, error)
	CountRedemptions(ctx context.Context, couponID string) (int64, error)
	CountUserRedemptions(ctx context.Context, couponID, userID string) (int64, error)
	ActiveSubscription(ctx context.Context, userID string) (*model.SubscriptionRecord, error)
}

// PreRegisterDiscordReader membaca status tautan & keanggotaan Discord user.
type PreRegisterDiscordReader interface {
	Status(ctx context.Context, userID string, forceCheckMember bool) (*dto.DiscordLinkStatus, error)
}

// PreRegisterService mengelola status dan klaim slot pra-peluncuran (Pre-Launch Lobby).
type PreRegisterService interface {
	Status(ctx context.Context, userID string, refreshDiscord bool) (*dto.PreRegisterStatusResponse, error)
	Claim(ctx context.Context, userID string, req dto.PreRegisterClaimRequest) (*dto.PreRegisterClaimResponse, error)
}

type preRegisterService struct {
	flags   *settings.Service
	users   PreRegisterUserReader
	store   PreRegisterStore
	pricing PricingService
	billing BillingService
	discord PreRegisterDiscordReader
	now     func() time.Time
}

// NewPreRegisterService merangkai layanan Pre-Launch Lobby dengan memakai ulang
// pricing, billing checkout gratis, dan verifikasi Discord yang sudah ada.
func NewPreRegisterService(
	flags *settings.Service,
	users PreRegisterUserReader,
	store PreRegisterStore,
	pricing PricingService,
	billing BillingService,
	discord PreRegisterDiscordReader,
) PreRegisterService {
	return &preRegisterService{
		flags:   flags,
		users:   users,
		store:   store,
		pricing: pricing,
		billing: billing,
		discord: discord,
		now:     func() time.Time { return time.Now().UTC() },
	}
}

func (s *preRegisterService) activePromoCouponCode(ctx context.Context, mode string) string {
	if s.flags == nil {
		return ""
	}
	switch mode {
	case settings.AccessModePreRegister:
		return s.flags.PreRegisterCouponCode(ctx)
	case settings.AccessModeOpen:
		return s.flags.LaunchPromoCouponCode(ctx)
	default:
		return ""
	}
}

func (s *preRegisterService) Status(ctx context.Context, userID string, refreshDiscord bool) (*dto.PreRegisterStatusResponse, error) {
	now := s.now()
	user, err := s.users.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}

	mode := settings.AccessModeInviteOnly
	var launchAtPair *dto.TimePair
	couponCode := ""
	if s.flags != nil {
		mode = s.flags.EffectiveAccessModeAt(ctx, now)
		if t, ok := s.flags.LaunchAt(ctx); ok {
			p := dto.NewTimePair(t)
			launchAtPair = &p
		}
		couponCode = s.activePromoCouponCode(ctx, mode)
	}

	resp := &dto.PreRegisterStatusResponse{
		AccessMode:    mode,
		ServerTime:    dto.NewTimePair(now),
		LaunchAt:      launchAtPair,
		EmailVerified: user.EmailVerifiedAt != nil,
		Plans:         []dto.PreRegisterPlanOption{},
	}

	if s.discord != nil {
		if dStatus, dErr := s.discord.Status(ctx, userID, refreshDiscord); dErr == nil {
			resp.Discord = dStatus
		}
	}

	var coupon *model.Coupon
	if couponCode != "" && s.store != nil {
		if found, cErr := s.store.FindCouponByCode(ctx, couponCode); cErr == nil && found != nil && found.IsActive && found.AllowFreeCheckout {
			withinWindow := (found.StartsAt.IsZero() || !now.Before(found.StartsAt)) &&
				(found.EndsAt.IsZero() || !now.After(found.EndsAt))
			if withinWindow {
				coupon = found
				resp.CouponConfigured = true
				resp.CouponCode = found.Code
				resp.PromoBadge = found.PromoBadge
				resp.PromoDescription = found.Description
				resp.MaxRedemptions = found.MaxRedemptions
				if found.ActivationStartsAt != nil && !found.ActivationStartsAt.IsZero() {
					p := dto.NewTimePair(*found.ActivationStartsAt)
					resp.ActivationStartsAt = &p
				}
				if found.ActivationEndsAt != nil && !found.ActivationEndsAt.IsZero() {
					p := dto.NewTimePair(*found.ActivationEndsAt)
					resp.ActivationEndsAt = &p
				}
				if found.MaxRedemptions > 0 {
					if used, uErr := s.store.CountRedemptions(ctx, found.ID); uErr == nil {
						rem := found.MaxRedemptions - int(used)
						if rem < 0 {
							rem = 0
						}
						resp.RemainingQuota = rem
					}
				}
				if userUsed, uErr := s.store.CountUserRedemptions(ctx, found.ID, userID); uErr == nil && userUsed > 0 {
					resp.Claimed = true
				}
			}
		}
	}

	// Cek langganan terjadwal atau aktif saat ini (mendukung idempoten, display slot terkunci,
	// dan mencegah klaim dobel di fase Open bagi member yang sudah punya paket aktif/pre-register).
	if s.store != nil {
		if sub, sErr := s.store.ActiveSubscription(ctx, userID); sErr == nil && sub != nil {
			if resp.Claimed || (!isFreeTier(sub.PlanCode) && (sub.CurrentPeriodStart.After(now) || sub.CurrentPeriodEnd.After(now))) {
				resp.Claimed = true
				resp.ClaimedPlanCode = sub.PlanCode
				resp.ClaimedPlanName = preRegisterPlanLabel(sub.PlanCode)
				ps := dto.NewTimePair(sub.CurrentPeriodStart)
				pe := dto.NewTimePair(sub.CurrentPeriodEnd)
				resp.ClaimedPeriodStart = &ps
				resp.ClaimedPeriodEnd = &pe
			}
		}
	}
	if !resp.Claimed && !isFreeTier(user.Tier) && user.Tier != model.TierPioneer &&
		((user.TierStartedAt != nil && user.TierStartedAt.After(now)) || (user.TierExpiresAt != nil && user.TierExpiresAt.After(now))) {
		resp.Claimed = true
		resp.ClaimedPlanCode = user.Tier
		resp.ClaimedPlanName = preRegisterPlanLabel(user.Tier)
		if user.TierStartedAt != nil {
			ps := dto.NewTimePair(*user.TierStartedAt)
			resp.ClaimedPeriodStart = &ps
		}
		if user.TierExpiresAt != nil {
			pe := dto.NewTimePair(*user.TierExpiresAt)
			resp.ClaimedPeriodEnd = &pe
		}
	}

	allowedCodes := []string{"plus", "plus_3"}
	if coupon != nil {
		allowedCodes = parseAllowedPlansList(coupon.AppliesToPlans)
	}
	allowedSet := make(map[string]struct{}, len(allowedCodes))
	for _, code := range allowedCodes {
		allowedSet[strings.ToLower(strings.TrimSpace(code))] = struct{}{}
	}

	if s.pricing != nil {
		allPlans, pErr := s.pricing.PlansForUser(ctx, userID)
		if pErr == nil {
			for _, plan := range allPlans {
				code := strings.ToLower(strings.TrimSpace(plan.Code))
				if _, ok := allowedSet[code]; !ok {
					continue
				}
				option := dto.PreRegisterPlanOption{
					Code:                 plan.Code,
					Name:                 plan.Name,
					MaxAccounts:          resolvePlanMaxAccounts(plan),
					PromoPriceUSDCents:   0,
					RenewalPriceUSDCents: plan.PriceUSDCents,
					Interval:             plan.Interval,
					Eligible:             false,
				}
				if coupon != nil && !resp.Claimed {
					if quote, qErr := s.pricing.Quote(ctx, userID, plan.Code, coupon.Code, false); qErr == nil && quote != nil {
						option.PromoPriceUSDCents = quote.TotalUSDCents
						option.Eligibility = quote.CouponEligibility
						option.Eligible = quote.TotalUSDCents == 0 &&
							quote.AllowFreeCheckout &&
							(quote.CouponEligibility == nil || quote.CouponEligibility.Eligible)
					}
				}
				resp.Plans = append(resp.Plans, option)
			}
		}
	}

	return resp, nil
}

func (s *preRegisterService) Claim(ctx context.Context, userID string, req dto.PreRegisterClaimRequest) (*dto.PreRegisterClaimResponse, error) {
	now := s.now()
	planCode := strings.ToLower(strings.TrimSpace(req.PlanCode))
	if planCode == "" {
		return nil, validation("pilih paket terlebih dahulu")
	}

	mode := settings.AccessModeInviteOnly
	couponCode := ""
	if s.flags != nil {
		mode = s.flags.EffectiveAccessModeAt(ctx, now)
		couponCode = s.activePromoCouponCode(ctx, mode)
	}
	if mode == settings.AccessModeInviteOnly {
		return nil, ErrInviteOnly
	}
	if couponCode == "" || s.store == nil {
		return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("promo gratis saat ini belum dikonfigurasi"))
	}

	coupon, err := s.store.FindCouponByCode(ctx, couponCode)
	if err != nil || coupon == nil || !coupon.IsActive || !coupon.AllowFreeCheckout {
		return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("promo gratis sedang tidak aktif"))
	}
	if (!coupon.StartsAt.IsZero() && now.Before(coupon.StartsAt)) || (!coupon.EndsAt.IsZero() && now.After(coupon.EndsAt)) {
		return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("periode klaim promo gratis sudah berakhir"))
	}

	// Validasi pilihan paket ada di daftar yang diizinkan kupon aktif.
	allowed := parseAllowedPlansList(coupon.AppliesToPlans)
	validPlan := false
	for _, a := range allowed {
		if a == planCode {
			validPlan = true
			break
		}
	}
	if !validPlan {
		return nil, validation("paket ini tidak termasuk dalam promo saat ini")
	}

	// Cegah klaim dobel: bila user sudah punya paket berbayar aktif/terjadwal (mis. member
	// pre-register yang sudah mengunci Pro 2 Akun), kembalikan status paketnya.
	if user, uErr := s.users.FindByID(ctx, userID); uErr == nil && user != nil &&
		!isFreeTier(user.Tier) && user.Tier != model.TierPioneer &&
		((user.TierStartedAt != nil && user.TierStartedAt.After(now)) || (user.TierExpiresAt != nil && user.TierExpiresAt.After(now))) {
		status, sErr := s.Status(ctx, userID, false)
		if sErr != nil {
			return nil, sErr
		}
		claimedCode := status.ClaimedPlanCode
		if claimedCode == "" {
			claimedCode = user.Tier
		}
		return &dto.PreRegisterClaimResponse{
			AlreadyClaimed: true,
			PlanCode:       claimedCode,
			PlanName:       preRegisterPlanLabel(claimedCode),
			PeriodStart:    status.ClaimedPeriodStart,
			PeriodEnd:      status.ClaimedPeriodEnd,
		}, nil
	}

	// Idempoten: jika user sudah pernah klaim kupon ini, kembalikan status slot yang sudah terkunci.
	if userUsed, uErr := s.store.CountUserRedemptions(ctx, coupon.ID, userID); uErr == nil && userUsed > 0 {
		status, sErr := s.Status(ctx, userID, false)
		if sErr != nil {
			return nil, sErr
		}
		claimedCode := status.ClaimedPlanCode
		if claimedCode == "" {
			claimedCode = planCode
		}
		return &dto.PreRegisterClaimResponse{
			AlreadyClaimed: true,
			PlanCode:       claimedCode,
			PlanName:       preRegisterPlanLabel(claimedCode),
			PeriodStart:    status.ClaimedPeriodStart,
			PeriodEnd:      status.ClaimedPeriodEnd,
		}, nil
	}

	// Delegasikan penuh ke BillingService.Checkout agar seluruh guard anti-abuse
	// (verified email, non-disposable, Discord link + member + min age, HasFreePromoRedemption,
	// FOR UPDATE kuota kupon, ActivationStartsAt -> TierStartedAt/TierExpiresAt) berjalan atomik.
	res, err := s.billing.Checkout(ctx, userID, dto.CheckoutRequest{
		PlanCode:   planCode,
		CouponCode: coupon.Code,
	})
	if err != nil {
		return nil, err
	}

	status, _ := s.Status(ctx, userID, false)
	out := &dto.PreRegisterClaimResponse{
		AlreadyClaimed: false,
		PlanCode:       planCode,
		PlanName:       preRegisterPlanLabel(planCode),
		InvoiceNumber:  res.InvoiceNumber,
	}
	if status != nil {
		out.PeriodStart = status.ClaimedPeriodStart
		out.PeriodEnd = status.ClaimedPeriodEnd
	}
	return out, nil
}

func resolvePlanMaxAccounts(plan dto.PublicPlan) int {
	if raw := strings.TrimSpace(plan.Features["max_accounts"]); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			return n
		}
	}
	switch strings.ToLower(strings.TrimSpace(plan.Code)) {
	case "plus":
		return 2
	case "plus_3":
		return 3
	case "plus_5":
		return 5
	case "plus_10":
		return 10
	case "basic":
		return 1
	default:
		return 0
	}
}

func preRegisterPlanLabel(code string) string {
	normalized := strings.ToLower(strings.TrimSpace(code))
	if normalized == "" {
		return ""
	}
	if label := model.TierDisplayName(normalized); label != normalized {
		return label
	}
	return strings.ToUpper(normalized)
}
