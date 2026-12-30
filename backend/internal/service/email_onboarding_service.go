package service

import (
	"context"
	"math"
	"strconv"
	"strings"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
)

// onboardingSteps adalah urutan langkah yang ditampilkan ke pengguna baru.
// Satu sumber untuk backend dan frontend, sehingga tidak ada dua versi.
var onboardingSteps = []string{
	"verifikasi_email",
	"hubungkan_broker",
	"pilih_strategi",
	"hubungkan_telegram",
	"setel_risiko",
}

// graceBannerDays adalah jarak hari saat peringatan mulai muncul.
const graceBannerDays = 7

// Onboarding mengembalikan posisi alur mulai pengguna.
func (s *emailAccountService) Onboarding(ctx context.Context, userID string) (*dto.OnboardingState, error) {
	user, err := s.store.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	return s.onboardingState(ctx, user)
}

// SaveOnboarding menyimpan langkah yang sudah selesai agar alur bisa
// dilanjutkan setelah keluar-tengah-jalan (plans/17 §5).
func (s *emailAccountService) SaveOnboarding(ctx context.Context, userID string, req dto.OnboardingRequest) (*dto.OnboardingState, error) {
	user, err := s.store.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if req.Step > len(onboardingSteps) {
		return nil, validation("langkah onboarding tidak dikenal")
	}
	// Langkah tidak pernah mundur: kembali ke halaman sebelumnya bukan berarti
	// membatalkan yang sudah diselesaikan.
	if req.Step > user.OnboardingStep {
		user.OnboardingStep = req.Step
	}
	if req.Done {
		user.OnboardingDone = true
		user.OnboardingStep = len(onboardingSteps)
	}
	if err := s.store.Update(ctx, user); err != nil {
		return nil, err
	}
	return s.onboardingState(ctx, user)
}

func (s *emailAccountService) onboardingState(ctx context.Context, user *model.User) (*dto.OnboardingState, error) {
	verified := user.EmailVerifiedAt != nil

	hasBroker := false
	hasRisk := false
	brokers, err := s.store.ListByUser(ctx, user.ID)
	if err == nil {
		for _, b := range brokers {
			if b.IsActive {
				hasBroker = true
			}
			if b.RiskPercent > 0 {
				hasRisk = true
			}
		}
	}

	hasStrategy := false
	subs, err := s.store.ListActiveByUser(ctx, user.ID)
	if err == nil && len(subs) > 0 {
		hasStrategy = true
	}

	telegramOK := user.TelegramChatID != nil && strings.TrimSpace(*user.TelegramChatID) != ""

	stepDone := map[string]bool{
		"verifikasi_email":   verified,
		"hubungkan_broker":   hasBroker,
		"pilih_strategi":     hasStrategy,
		"hubungkan_telegram": telegramOK,
		"setel_risiko":       hasRisk,
	}

	completedCount := 0
	for _, stepKey := range onboardingSteps {
		if stepDone[stepKey] {
			completedCount++
		}
	}

	effectiveStep := user.OnboardingStep
	if completedCount > effectiveStep {
		effectiveStep = completedCount
	}

	allDone := user.OnboardingDone || completedCount == len(onboardingSteps)

	nextAction := ""
	for _, stepKey := range onboardingSteps {
		if !stepDone[stepKey] {
			nextAction = stepKey
			break
		}
	}

	return &dto.OnboardingState{
		Step:             effectiveStep,
		Done:             allDone,
		TotalSteps:       len(onboardingSteps),
		Steps:            onboardingSteps,
		StepDone:         stepDone,
		CompletedCount:   completedCount,
		HasBroker:        hasBroker,
		Verified:         verified,
		TelegramOK:       telegramOK,
		StrategySelected: hasStrategy,
		RiskConfigured:   hasRisk,
		NextAction:       nextAction,
	}, nil
}

// nextOnboardingAction memilih satu langkah berikutnya agar tampilan tidak
// memaksa pengguna menebak apa yang harus dilakukan.
func nextOnboardingAction(user *model.User) string {
	if user.EmailVerifiedAt == nil {
		return onboardingSteps[0]
	}
	if user.OnboardingStep >= len(onboardingSteps) {
		return ""
	}
	return onboardingSteps[user.OnboardingStep]
}

// Banner merangkum keadaan langganan untuk banner dashboard.
func (s *emailAccountService) Banner(ctx context.Context, userID string) (*dto.SubscriptionBanner, error) {
	user, err := s.store.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	now := s.now()
	expiry := user.TierExpiresAt
	if expiry == nil {
		label := "Free"
		if user.Tier != "" {
			label = model.TierDisplayName(user.Tier)
		}
		return &dto.SubscriptionBanner{
			State:   "normal",
			Title:   "Paket " + label,
			Message: "Tidak ada batas waktu pada paket ini.",
			Level:   "tier",
		}, nil
	}

	planCode := ""
	if user.Tier != "" && user.Tier != model.TierFree && user.Tier != model.TierPioneer {
		planCode = user.Tier
	}

	remainingHours := expiry.Sub(now).Hours()
	daysLeft := int(math.Ceil(remainingHours / 24))
	if daysLeft < 0 {
		daysLeft = 0
	}

	bannerThreshold := graceBannerDays
	if s.billingHideDays != nil {
		if hideDays := s.billingHideDays(ctx); hideDays > 0 && hideDays < bannerThreshold {
			bannerThreshold = hideDays
		}
	}

	switch {
	case now.After(*expiry):
		// Masa tenggang tetap memberi akses baca; entry baru ditahan Runner.
		if user.GraceUntil != nil && now.Before(*user.GraceUntil) {
			return &dto.SubscriptionBanner{
				State:     "grace",
				Title:     "Langganan berakhir, masa tenggang aktif",
				Message:   "Entry baru ditahan sampai pembayaran diterima. Posisi berjalan tetap dikelola.",
				PlanCode:  planCode,
				ExpiresAt: user.GraceUntil,
				DaysLeft:  daysUntil(now, *user.GraceUntil),
				Level:     "warning",
			}, nil
		}
		return &dto.SubscriptionBanner{
			State:     "expired",
			Title:     "Langganan berakhir",
			Message:   "Perpanjang langganan untuk membuka entry baru.",
			PlanCode:  planCode,
			ExpiresAt: expiry,
			Level:     "critical",
		}, nil
	case daysLeft <= bannerThreshold:
		dayText := "hari ini"
		if daysLeft >= 1 {
			dayText = strconv.Itoa(daysLeft) + " hari lagi"
		}
		return &dto.SubscriptionBanner{
			State:     "ending",
			Title:     "Paket " + model.TierDisplayName(user.Tier) + " berakhir " + dayText,
			Message:   "Perpanjang sekarang agar eksekusi tidak tertahan.",
			PlanCode:  planCode,
			ExpiresAt: expiry,
			DaysLeft:  daysLeft,
			Level:     "warning",
		}, nil
	default:
		return &dto.SubscriptionBanner{
			State:     "normal",
			Title:     "Paket " + model.TierDisplayName(user.Tier),
			Message:   "Aktif sampai tanggal berikut.",
			PlanCode:  planCode,
			ExpiresAt: expiry,
			DaysLeft:  daysLeft,
			Level:     "info",
		}, nil
	}
}

// tierLabel menampilkan nama paket dengan huruf awal besar.
func tierLabel(tier string) string {
	if tier == "" {
		return "Free"
	}
	return strings.ToUpper(tier[:1]) + tier[1:]
}

func daysUntil(now, target time.Time) int {
	days := int(target.Sub(now).Hours() / 24)
	if days < 0 {
		return 0
	}
	return days
}
