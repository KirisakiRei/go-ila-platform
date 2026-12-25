package repository

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"

	"ila/backend/internal/model"
	"ila/backend/internal/timezone"
)

// ReportRepository membaca angka ringkas untuk laporan bisnis.
// Tidak ada laporan PnL lintas pengguna: angka trading bukan urusan bisnis.
type ReportRepository interface {
	Revenue(ctx context.Context, from, to time.Time) (RevenueSummary, error)
	CustomerSummary(ctx context.Context, from, to, now time.Time) (CustomerRow, error)
	CouponUsage(ctx context.Context, from, to time.Time) ([]CouponUsageRow, error)
	ExecutionSummary(ctx context.Context, from, to time.Time) (ExecutionRow, error)
	NotificationSummary(ctx context.Context, from, to time.Time) (NotificationRow, error)
}

// RevenueRow adalah pendapatan satu hari WIB dalam sen USD.
type RevenueRow struct {
	Date           string
	PaidUSDCents   int64
	RefundUSDCents int64
	Count          int64
}

// RevenuePlanStat merangkum pemasukan invoice berbayar per paket.
type RevenuePlanStat struct {
	PlanCode     string
	Count        int64
	PaidUSDCents int64
	TotalIDR     int64
}

// RevenueActionStat merangkum transaksi per aksi billing.
type RevenueActionStat struct {
	Action       string
	Count        int64
	PaidUSDCents int64
}

// RevenueRailStat merangkum transaksi per jalur pembayaran.
type RevenueRailStat struct {
	Rail         string
	Count        int64
	PaidUSDCents int64
	TotalIDR     int64
}

// RevenueSummary menyatukan total, breakdown, dan tren harian WIB.
type RevenueSummary struct {
	GrossUSDCents    int64
	RefundUSDCents   int64
	GrossIDR         int64
	RefundIDR        int64
	PaidInvoiceCount int64
	FreePromoCount   int64
	Daily            []RevenueRow
	ByPlan           []RevenuePlanStat
	ByAction         []RevenueActionStat
	ByRail           []RevenueRailStat
}

// TierBreakdownRow adalah jumlah pengguna pada satu paket efektif saat ini.
type TierBreakdownRow struct {
	Tier           string
	Total          int64
	BillingActive  int64
	InviteOrManual int64
}

// CustomerRow adalah ringkasan basis pengguna, paket, sumber, dan retensi.
type CustomerRow struct {
	TotalUsers         int64
	NewUsers           int64
	PaidUsers          int64
	Canceled           int64
	TrialStarted       int64
	PreRegister        int64
	PreRegisterClaimed int64
	InviteUsers        int64
	PublicUsers        int64
	SubActive          int64
	SubScheduled       int64
	SubGrace           int64
	SubScheduledDown   int64
	SubNotRenewed      int64
	TierBreakdown      []TierBreakdownRow
}

// CouponUsageRow adalah pemakaian satu kupon.
type CouponUsageRow struct {
	Code             string
	Uses             int64
	FreeUses         int64
	DiscountUSDCents int64
}

// ExecutionRow adalah ringkasan eksekusi.
type ExecutionRow struct {
	Total  int64
	Closed int64
	DryRun int64
}

// NotificationRow adalah ringkasan pengiriman notifikasi.
type NotificationRow struct {
	Sent   int64
	Failed int64
}

type reportRepository struct {
	db *gorm.DB
}

// NewReportRepository membuat pembaca laporan.
func NewReportRepository(db *gorm.DB) ReportRepository {
	return &reportRepository{db: db}
}

// Revenue menghitung invoice lunas dan refund secara terpisah dalam bucket hari WIB.
// Invoice promo gratis ($0) dicatat di FreePromoCount dan aksi free_promo agar
// tidak tercampur dengan jumlah invoice berbayar.
func (r *reportRepository) Revenue(ctx context.Context, from, to time.Time) (RevenueSummary, error) {
	var invoices []struct {
		PaidAt        *time.Time `gorm:"column:paid_at"`
		PlanCode      string     `gorm:"column:plan_code"`
		BillingAction string     `gorm:"column:billing_action"`
		Rail          string     `gorm:"column:rail"`
		TotalUSDCents int64      `gorm:"column:total_usd_cents"`
		TotalIDR      int64      `gorm:"column:total_idr"`
	}
	if err := r.db.WithContext(ctx).Model(&model.Invoice{}).
		Select("paid_at, plan_code, billing_action, rail, total_usd_cents, total_idr").
		Where("status = ? AND paid_at IS NOT NULL AND paid_at >= ? AND paid_at < ?", model.InvoicePaid, from, to).
		Find(&invoices).Error; err != nil {
		return RevenueSummary{}, fmt.Errorf("membaca pendapatan: %w", err)
	}

	var refunds []struct {
		CreatedAt      time.Time `gorm:"column:created_at"`
		AmountUSDCents int64     `gorm:"column:amount_usd_cents"`
		AmountIDR      int64     `gorm:"column:amount_idr"`
	}
	if err := r.db.WithContext(ctx).Model(&model.Refund{}).
		Select("created_at, amount_usd_cents, amount_idr").
		Where("created_at >= ? AND created_at < ?", from, to).
		Find(&refunds).Error; err != nil {
		return RevenueSummary{}, fmt.Errorf("membaca refund: %w", err)
	}

	out := RevenueSummary{}
	dailyMap := make(map[string]*RevenueRow)
	planMap := make(map[string]*RevenuePlanStat)
	actionMap := make(map[string]*RevenueActionStat)
	railMap := make(map[string]*RevenueRailStat)

	for _, inv := range invoices {
		if inv.TotalUSDCents <= 0 {
			out.FreePromoCount++
			act := actionMap["free_promo"]
			if act == nil {
				act = &RevenueActionStat{Action: "free_promo"}
				actionMap["free_promo"] = act
			}
			act.Count++
			continue
		}

		out.PaidInvoiceCount++
		out.GrossUSDCents += inv.TotalUSDCents
		out.GrossIDR += inv.TotalIDR

		if inv.PaidAt != nil {
			dayKey := inv.PaidAt.In(timezone.WIB).Format("2006-01-02")
			day := dailyMap[dayKey]
			if day == nil {
				day = &RevenueRow{Date: dayKey}
				dailyMap[dayKey] = day
			}
			day.PaidUSDCents += inv.TotalUSDCents
			day.Count++
		}

		planCode := strings.ToLower(strings.TrimSpace(inv.PlanCode))
		if planCode == "" {
			planCode = "lainnya"
		}
		planStat := planMap[planCode]
		if planStat == nil {
			planStat = &RevenuePlanStat{PlanCode: planCode}
			planMap[planCode] = planStat
		}
		planStat.Count++
		planStat.PaidUSDCents += inv.TotalUSDCents
		planStat.TotalIDR += inv.TotalIDR

		actionKey := strings.ToLower(strings.TrimSpace(inv.BillingAction))
		if actionKey == "" {
			actionKey = model.BillingActionNew
		}
		act := actionMap[actionKey]
		if act == nil {
			act = &RevenueActionStat{Action: actionKey}
			actionMap[actionKey] = act
		}
		act.Count++
		act.PaidUSDCents += inv.TotalUSDCents

		railKey := strings.ToLower(strings.TrimSpace(inv.Rail))
		if railKey == "" {
			railKey = "fiat"
		}
		railStat := railMap[railKey]
		if railStat == nil {
			railStat = &RevenueRailStat{Rail: railKey}
			railMap[railKey] = railStat
		}
		railStat.Count++
		railStat.PaidUSDCents += inv.TotalUSDCents
		railStat.TotalIDR += inv.TotalIDR
	}

	for _, ref := range refunds {
		out.RefundUSDCents += ref.AmountUSDCents
		out.RefundIDR += ref.AmountIDR

		dayKey := ref.CreatedAt.In(timezone.WIB).Format("2006-01-02")
		day := dailyMap[dayKey]
		if day == nil {
			day = &RevenueRow{Date: dayKey}
			dailyMap[dayKey] = day
		}
		day.RefundUSDCents += ref.AmountUSDCents
	}

	out.Daily = make([]RevenueRow, 0, len(dailyMap))
	for _, day := range dailyMap {
		out.Daily = append(out.Daily, *day)
	}
	sort.Slice(out.Daily, func(i, j int) bool { return out.Daily[i].Date < out.Daily[j].Date })

	out.ByPlan = make([]RevenuePlanStat, 0, len(planMap))
	for _, p := range planMap {
		out.ByPlan = append(out.ByPlan, *p)
	}
	sort.Slice(out.ByPlan, func(i, j int) bool {
		if out.ByPlan[i].PaidUSDCents != out.ByPlan[j].PaidUSDCents {
			return out.ByPlan[i].PaidUSDCents > out.ByPlan[j].PaidUSDCents
		}
		return out.ByPlan[i].PlanCode < out.ByPlan[j].PlanCode
	})

	actionOrder := map[string]int{
		model.BillingActionNew:              1,
		model.BillingActionRenew:            2,
		model.BillingActionUpgrade:          3,
		model.BillingActionDowngradeRenewal: 4,
		"free_promo":                        5,
	}
	out.ByAction = make([]RevenueActionStat, 0, len(actionMap))
	for _, a := range actionMap {
		out.ByAction = append(out.ByAction, *a)
	}
	sort.Slice(out.ByAction, func(i, j int) bool {
		oi, oki := actionOrder[out.ByAction[i].Action]
		oj, okj := actionOrder[out.ByAction[j].Action]
		if oki && okj && oi != oj {
			return oi < oj
		}
		return out.ByAction[i].Action < out.ByAction[j].Action
	})

	out.ByRail = make([]RevenueRailStat, 0, len(railMap))
	for _, rl := range railMap {
		out.ByRail = append(out.ByRail, *rl)
	}
	sort.Slice(out.ByRail, func(i, j int) bool { return out.ByRail[i].Rail < out.ByRail[j].Rail })

	return out, nil
}

// CustomerSummary menghitung snapshot basis pelanggan saat ini (role='user')
// serta pertumbuhan, pengguna berbayar, dan non-perpanjangan pada rentang terpilih.
func (r *reportRepository) CustomerSummary(ctx context.Context, from, to, now time.Time) (CustomerRow, error) {
	var users []struct {
		ID                 string
		Tier               string
		TierStartedAt      *time.Time
		TierExpiresAt      *time.Time
		RegistrationSource string
		CreatedAt          time.Time
		TrialStartedAt     *time.Time
	}
	if err := r.db.WithContext(ctx).Model(&model.User{}).
		Select("id, tier, tier_started_at, tier_expires_at, registration_source, created_at, trial_started_at").
		Where("role = ? AND status <> ? AND deleted_at IS NULL", "user", model.UserStatusDeleted).
		Find(&users).Error; err != nil {
		return CustomerRow{}, fmt.Errorf("membaca daftar pelanggan: %w", err)
	}

	var subs []struct {
		UserID             string
		PlanCode           string
		Status             string
		CurrentPeriodStart time.Time
		CurrentPeriodEnd   time.Time
		ScheduledPlanCode  string
		UpdatedAt          time.Time
	}
	if err := r.db.WithContext(ctx).Model(&model.SubscriptionRecord{}).
		Select("user_id, plan_code, status, current_period_start, current_period_end, scheduled_plan_code, updated_at").
		Order("current_period_end DESC, updated_at DESC").
		Find(&subs).Error; err != nil {
		return CustomerRow{}, fmt.Errorf("membaca langganan: %w", err)
	}

	var paidUsers int64
	if err := r.db.WithContext(ctx).Model(&model.Invoice{}).
		Where("status = ? AND total_usd_cents > 0 AND paid_at IS NOT NULL AND paid_at >= ? AND paid_at < ?",
			model.InvoicePaid, from, to).
		Distinct("user_id").Count(&paidUsers).Error; err != nil {
		return CustomerRow{}, fmt.Errorf("menghitung pengguna berbayar: %w", err)
	}

	// Kumpulkan status langganan terbaru per pengguna (hanya pelanggan valid).
	customerSet := make(map[string]struct{}, len(users))
	for _, u := range users {
		customerSet[u.ID] = struct{}{}
	}
	type subSnap struct {
		PlanCode          string
		Status            string
		PeriodStart       time.Time
		PeriodEnd         time.Time
		ScheduledPlanCode string
		UpdatedAt         time.Time
	}
	latestSubByUser := make(map[string]subSnap, len(subs))
	for _, s := range subs {
		if _, ok := customerSet[s.UserID]; !ok {
			continue
		}
		if _, seen := latestSubByUser[s.UserID]; seen {
			continue
		}
		latestSubByUser[s.UserID] = subSnap{
			PlanCode:          strings.ToLower(strings.TrimSpace(s.PlanCode)),
			Status:            strings.ToLower(strings.TrimSpace(s.Status)),
			PeriodStart:       s.CurrentPeriodStart,
			PeriodEnd:         s.CurrentPeriodEnd,
			ScheduledPlanCode: strings.TrimSpace(s.ScheduledPlanCode),
			UpdatedAt:         s.UpdatedAt,
		}
	}

	// Hitung juga jumlah pengguna yang tidak melanjutkan pada periode terpilih.
	var canceledInPeriod int64
	if err := r.db.WithContext(ctx).Model(&model.SubscriptionRecord{}).
		Where("status IN ? AND updated_at >= ? AND updated_at < ?",
			[]string{model.SubStatusCanceled, model.SubStatusPastDue}, from, to).
		Distinct("user_id").Count(&canceledInPeriod).Error; err != nil {
		return CustomerRow{}, fmt.Errorf("menghitung pelanggan berhenti: %w", err)
	}

	row := CustomerRow{
		TotalUsers: int64(len(users)),
		PaidUsers:  paidUsers,
		Canceled:   canceledInPeriod,
	}

	tierStats := make(map[string]*TierBreakdownRow)
	ensureTier := func(code string) *TierBreakdownRow {
		if st, ok := tierStats[code]; ok {
			return st
		}
		st := &TierBreakdownRow{Tier: code}
		tierStats[code] = st
		return st
	}
	// Pastikan paket inti selalu muncul meski jumlahnya 0 agar admin langsung melihat sebaran penuh.
	for _, core := range []string{
		model.TierFree,
		model.TierBasic,
		model.TierPlus,
		model.TierPlus3,
		model.TierPlus5,
		model.TierPlus10,
		model.TierPioneer,
	} {
		ensureTier(core)
	}

	for _, u := range users {
		if !u.CreatedAt.Before(from) && u.CreatedAt.Before(to) {
			row.NewUsers++
		}
		if u.TrialStartedAt != nil && !u.TrialStartedAt.Before(from) && u.TrialStartedAt.Before(to) {
			row.TrialStarted++
		}

		sub, hasSub := latestSubByUser[u.ID]
		switch strings.ToLower(strings.TrimSpace(u.RegistrationSource)) {
		case model.RegistrationSourcePreRegister:
			row.PreRegister++
			if (hasSub && sub.PlanCode != "" && sub.PlanCode != model.TierFree) ||
				(u.TierStartedAt != nil && u.TierStartedAt.After(now) && u.Tier != "" && u.Tier != model.TierFree) {
				row.PreRegisterClaimed++
			}
		case model.RegistrationSourceInvite:
			row.InviteUsers++
		default:
			row.PublicUsers++
		}

		effTier := effectiveReportTier(u.Tier, u.TierStartedAt, u.TierExpiresAt, now)
		st := ensureTier(effTier)
		st.Total++

		isBillingActive := hasSub &&
			sub.PlanCode != "" &&
			sub.PlanCode != model.TierFree &&
			(sub.Status == model.SubStatusActive || sub.Status == model.SubStatusGrace) &&
			!sub.PeriodStart.After(now) &&
			(sub.Status == model.SubStatusGrace || sub.PeriodEnd.After(now))

		if effTier != model.TierFree {
			if isBillingActive && effTier != model.TierPioneer {
				st.BillingActive++
			} else {
				st.InviteOrManual++
			}
		}
	}

	for _, sub := range latestSubByUser {
		if sub.PlanCode == "" || sub.PlanCode == model.TierFree {
			continue
		}
		switch sub.Status {
		case model.SubStatusActive:
			if sub.PeriodStart.After(now) {
				row.SubScheduled++
			} else if sub.PeriodEnd.After(now) {
				row.SubActive++
			} else {
				row.SubGrace++
			}
			if sub.ScheduledPlanCode != "" {
				row.SubScheduledDown++
			}
		case model.SubStatusGrace:
			row.SubGrace++
			if sub.ScheduledPlanCode != "" {
				row.SubScheduledDown++
			}
		case model.SubStatusPastDue, model.SubStatusCanceled:
			row.SubNotRenewed++
		}
	}

	tierOrder := map[string]int{
		model.TierFree:     1,
		model.TierBasic:    2,
		model.TierPlus:     3,
		model.TierPlus3:    4,
		model.TierPlus5:    5,
		model.TierPlus10:   6,
		model.TierPioneer:  7,
		model.TierUltimate: 8,
	}
	row.TierBreakdown = make([]TierBreakdownRow, 0, len(tierStats))
	for _, st := range tierStats {
		if st.Tier == model.TierUltimate && st.Total == 0 {
			continue
		}
		row.TierBreakdown = append(row.TierBreakdown, *st)
	}
	sort.Slice(row.TierBreakdown, func(i, j int) bool {
		oi, oki := tierOrder[row.TierBreakdown[i].Tier]
		oj, okj := tierOrder[row.TierBreakdown[j].Tier]
		if oki && okj && oi != oj {
			return oi < oj
		}
		return row.TierBreakdown[i].Tier < row.TierBreakdown[j].Tier
	})

	return row, nil
}

func effectiveReportTier(tier string, startedAt, expiresAt *time.Time, now time.Time) string {
	clean := strings.ToLower(strings.TrimSpace(tier))
	if clean == model.TierPioneer {
		return model.TierPioneer
	}
	if clean == "" || clean == model.TierFree {
		return model.TierFree
	}
	if startedAt != nil && now.Before(*startedAt) {
		return model.TierFree
	}
	if expiresAt != nil && now.After(*expiresAt) {
		return model.TierFree
	}
	return clean
}

func (r *reportRepository) CouponUsage(ctx context.Context, from, to time.Time) ([]CouponUsageRow, error) {
	var coupons []struct {
		ID   string
		Code string
	}
	if err := r.db.WithContext(ctx).Model(&model.Coupon{}).
		Select("id, code").
		Where("deleted_at IS NULL").
		Find(&coupons).Error; err != nil {
		return nil, fmt.Errorf("membaca daftar kupon: %w", err)
	}

	var redemptions []struct {
		CouponID         string `gorm:"column:coupon_id"`
		IsFreeCheckout   bool   `gorm:"column:is_free_checkout"`
		DiscountUSDCents int64  `gorm:"column:discount_usd_cents"`
	}
	if err := r.db.WithContext(ctx).Model(&model.CouponRedemption{}).
		Select("coupon_id, is_free_checkout, discount_usd_cents").
		Where("redeemed_at >= ? AND redeemed_at < ?", from, to).
		Find(&redemptions).Error; err != nil {
		return nil, fmt.Errorf("membaca pemakaian kupon: %w", err)
	}

	byID := make(map[string]*CouponUsageRow, len(coupons))
	for _, c := range coupons {
		byID[c.ID] = &CouponUsageRow{Code: c.Code}
	}
	for _, red := range redemptions {
		item, ok := byID[red.CouponID]
		if !ok {
			continue
		}
		item.Uses++
		if red.IsFreeCheckout {
			item.FreeUses++
		}
		item.DiscountUSDCents += red.DiscountUSDCents
	}

	rows := make([]CouponUsageRow, 0, len(byID))
	for _, item := range byID {
		rows = append(rows, *item)
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Uses != rows[j].Uses {
			return rows[i].Uses > rows[j].Uses
		}
		return rows[i].Code < rows[j].Code
	})
	return rows, nil
}

func (r *reportRepository) ExecutionSummary(ctx context.Context, from, to time.Time) (ExecutionRow, error) {
	var row ExecutionRow
	err := r.db.WithContext(ctx).Model(&model.Position{}).
		Select(`COUNT(*) AS total,
			COUNT(*) FILTER (WHERE status LIKE 'CLOSED%') AS closed,
			COUNT(*) FILTER (WHERE is_dry_run) AS dry_run`).
		Where("opened_at >= ? AND opened_at < ?", from, to).Scan(&row).Error
	if err != nil {
		return ExecutionRow{}, fmt.Errorf("membaca ringkasan eksekusi: %w", err)
	}
	return row, nil
}

func (r *reportRepository) NotificationSummary(ctx context.Context, from, to time.Time) (NotificationRow, error) {
	var row NotificationRow
	err := r.db.WithContext(ctx).Model(&model.NotificationLog{}).
		Select(`COUNT(*) FILTER (WHERE status = 'sent') AS sent,
			COUNT(*) FILTER (WHERE status = 'failed') AS failed`).
		Where("created_at >= ? AND created_at < ?", from, to).Scan(&row).Error
	if err != nil {
		return NotificationRow{}, fmt.Errorf("membaca ringkasan notifikasi: %w", err)
	}
	return row, nil
}
