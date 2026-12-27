package repository

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

type pricingRepository struct {
	db *gorm.DB
}

// NewPricingRepository membuat data harga, kupon, dan kredit.
func NewPricingRepository(db *gorm.DB) *pricingRepository {
	return &pricingRepository{db: db}
}

func (r *pricingRepository) ListPlans(ctx context.Context) ([]model.Plan, error) {
	var plans []model.Plan
	if err := r.db.WithContext(ctx).Order("sort_order ASC, code ASC").Find(&plans).Error; err != nil {
		return nil, fmt.Errorf("membaca paket: %w", err)
	}
	return plans, nil
}

func (r *pricingRepository) FindPlan(ctx context.Context, code string) (*model.Plan, error) {
	var plan model.Plan
	err := r.db.WithContext(ctx).Where("code = ?", code).First(&plan).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca paket: %w", err)
	}
	return &plan, nil
}

func (r *pricingRepository) SavePlan(ctx context.Context, plan *model.Plan, features map[string]string) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		plan.UpdatedAt = time.Now().UTC()
		if err := tx.Save(plan).Error; err != nil {
			return fmt.Errorf("menyimpan paket: %w", err)
		}
		for key, value := range features {
			row := &model.PlanFeature{PlanCode: plan.Code, FeatureKey: key, Value: value}
			if err := tx.Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "plan_code"}, {Name: "feature_key"}},
				DoUpdates: clause.AssignmentColumns([]string{"value"}),
			}).Create(row).Error; err != nil {
				return fmt.Errorf("menyimpan fitur paket: %w", err)
			}
		}
		return nil
	})
}

func (r *pricingRepository) FeaturesOfPlan(ctx context.Context, code string) (map[string]string, error) {
	var rows []model.PlanFeature
	if err := r.db.WithContext(ctx).Where("plan_code = ?", code).Find(&rows).Error; err != nil {
		return nil, fmt.Errorf("membaca fitur paket: %w", err)
	}
	out := make(map[string]string, len(rows))
	for _, row := range rows {
		out[row.FeatureKey] = row.Value
	}
	return out, nil
}

func (r *pricingRepository) ActiveOverride(ctx context.Context, planCode string, at time.Time) (*model.PriceOverride, error) {
	var row model.PriceOverride
	err := r.db.WithContext(ctx).
		Where("plan_code = ? AND is_active = ? AND starts_at <= ? AND ends_at > ?", planCode, true, at, at).
		Order("starts_at DESC").Limit(1).Find(&row).Error
	if err != nil {
		return nil, fmt.Errorf("membaca harga kampanye: %w", err)
	}
	if row.ID == "" {
		return nil, nil
	}
	return &row, nil
}

func (r *pricingRepository) FindGuard(ctx context.Context, planCode string) (*model.PricingGuard, error) {
	var row model.PricingGuard
	err := r.db.WithContext(ctx).Where("plan_code = ?", planCode).Limit(1).Find(&row).Error
	if err != nil {
		return nil, fmt.Errorf("membaca batas bawah harga: %w", err)
	}
	if row.PlanCode == "" {
		return nil, nil
	}
	return &row, nil
}

func (r *pricingRepository) SaveGuard(ctx context.Context, guard *model.PricingGuard) error {
	guard.UpdatedAt = time.Now().UTC()
	if err := r.db.WithContext(ctx).Save(guard).Error; err != nil {
		return fmt.Errorf("menyimpan batas bawah harga: %w", err)
	}
	return nil
}

func (r *pricingRepository) FindCouponByCode(ctx context.Context, code string) (*model.Coupon, error) {
	var coupon model.Coupon
	err := r.db.WithContext(ctx).Where("code = ?", code).First(&coupon).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca kupon: %w", err)
	}
	return &coupon, nil
}

// FindCouponByCodeForUpdate mengunci baris kupon di dalam transaksi (FOR UPDATE)
// agar validasi stok MaxRedemptions aman dari race condition.
func (r *pricingRepository) FindCouponByCodeForUpdate(ctx context.Context, code string) (*model.Coupon, error) {
	var coupon model.Coupon
	q := r.db.WithContext(ctx)
	if r.db.Dialector != nil && r.db.Dialector.Name() != "sqlite" {
		q = q.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	err := q.Where("code = ?", code).First(&coupon).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("mengunci kupon: %w", err)
	}
	return &coupon, nil
}

// ListPublicPromoCoupons mengambil kupon aktif bertanda show_on_pricing yang sedang berlaku.
func (r *pricingRepository) ListPublicPromoCoupons(ctx context.Context, at time.Time) ([]model.Coupon, error) {
	var rows []model.Coupon
	err := r.db.WithContext(ctx).
		Where("is_active = ? AND show_on_pricing = ? AND starts_at <= ? AND ends_at >= ?", true, true, at, at).
		Order("created_at DESC").
		Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca promo publik: %w", err)
	}
	return rows, nil
}

// CountDiscordRedemptions menghitung pemakaian satu kupon oleh identitas Discord tertentu.
func (r *pricingRepository) CountDiscordRedemptions(ctx context.Context, couponID, discordUserID string) (int64, error) {
	if discordUserID == "" {
		return 0, nil
	}
	var total int64
	err := r.db.WithContext(ctx).Model(&model.CouponRedemption{}).
		Where("coupon_id = ? AND discord_user_id = ?", couponID, discordUserID).
		Count(&total).Error
	if err != nil {
		return 0, fmt.Errorf("menghitung pemakaian kupon discord: %w", err)
	}
	return total, nil
}

// HasFreePromoRedemption mengecek apakah user atau identitas Discord pernah
// mengklaim promo gratis sebelumnya (lintas kampanye).
func (r *pricingRepository) HasFreePromoRedemption(ctx context.Context, userID, discordUserID string) (bool, error) {
	var total int64
	q := r.db.WithContext(ctx).Model(&model.CouponRedemption{}).Where("is_free_checkout = ?", true)
	if discordUserID != "" {
		q = q.Where("(user_id = ? OR discord_user_id = ?)", userID, discordUserID)
	} else {
		q = q.Where("user_id = ?", userID)
	}
	if err := q.Count(&total).Error; err != nil {
		return false, fmt.Errorf("memeriksa riwayat promo gratis: %w", err)
	}
	return total > 0, nil
}

// ActivePromoPairRestriction memeriksa apakah user sedang terikat pembatasan pair
// dari kupon promo yang diklaim. Pembatasan otomatis gugur bila masa berlaku
// promo berakhir atau user sudah melunasi invoice berbayar setelah klaim kupon.
func (r *pricingRepository) ActivePromoPairRestriction(ctx context.Context, userID string, now time.Time) (*model.PromoPairRestriction, error) {
	if userID == "" {
		return nil, nil
	}
	byUser, err := r.ActivePromoPairRestrictionsByUsers(ctx, []string{userID}, now)
	if err != nil {
		return nil, err
	}
	return byUser[userID], nil
}

// ActivePromoPairRestrictionsByUsers memuat pembatasan pair promo aktif untuk
// sekumpulan user sekaligus (tanpa N+1 di runner fan-out).
func (r *pricingRepository) ActivePromoPairRestrictionsByUsers(ctx context.Context, userIDs []string, now time.Time) (map[string]*model.PromoPairRestriction, error) {
	out := make(map[string]*model.PromoPairRestriction)
	if len(userIDs) == 0 {
		return out, nil
	}

	type claimRow struct {
		UserID           string
		CouponCode       string
		AllowedPairs     string
		ActivationEndsAt *time.Time
		RedeemedAt       time.Time
		InvoicePeriodEnd *time.Time
	}

	const chunkSize = 500
	candidates := make(map[string]claimRow)
	for start := 0; start < len(userIDs); start += chunkSize {
		end := start + chunkSize
		if end > len(userIDs) {
			end = len(userIDs)
		}
		var rows []claimRow
		err := r.db.WithContext(ctx).
			Table("coupon_redemption AS cr").
			Select("cr.user_id AS user_id, c.code AS coupon_code, c.allowed_pairs AS allowed_pairs, c.activation_ends_at AS activation_ends_at, cr.redeemed_at AS redeemed_at, inv.period_end AS invoice_period_end").
			Joins("JOIN coupon AS c ON c.id = cr.coupon_id").
			Joins("LEFT JOIN invoice AS inv ON inv.id = cr.invoice_id").
			Where("cr.user_id IN ? AND c.allowed_pairs <> ''", userIDs[start:end]).
			Order("cr.redeemed_at DESC").
			Scan(&rows).Error
		if err != nil {
			return nil, fmt.Errorf("membaca pembatasan pair kupon promo: %w", err)
		}
		for _, row := range rows {
			if _, exists := candidates[row.UserID]; exists {
				continue
			}
			var lockedUntil *time.Time
			if row.ActivationEndsAt != nil && !row.ActivationEndsAt.IsZero() {
				t := row.ActivationEndsAt.UTC()
				lockedUntil = &t
			} else if row.InvoicePeriodEnd != nil && !row.InvoicePeriodEnd.IsZero() {
				t := row.InvoicePeriodEnd.UTC()
				lockedUntil = &t
			}
			// Bila batas akhir promo sudah lewat (mis. masuk 1 Feb), otomatis terbuka penuh.
			if lockedUntil != nil && !now.Before(*lockedUntil) {
				continue
			}
			rules, canonical := model.ParseAllowedPairs(row.AllowedPairs)
			if len(rules) == 0 {
				continue
			}
			candidates[row.UserID] = row
			out[row.UserID] = &model.PromoPairRestriction{
				CouponCode:   row.CouponCode,
				AllowedPairs: canonical,
				LockedUntil:  lockedUntil,
				Rules:        rules,
			}
		}
	}

	if len(out) == 0 {
		return out, nil
	}

	// User yang sudah melunasi invoice berbayar setelah klaim kupon langsung
	// keluar dari pembatasan promo tanpa menunggu bulan berikutnya.
	candIDs := make([]string, 0, len(out))
	for uid := range out {
		candIDs = append(candIDs, uid)
	}
	type paidRow struct {
		UserID    string
		PaidAt    *time.Time
		CreatedAt time.Time
	}
	for start := 0; start < len(candIDs); start += chunkSize {
		end := start + chunkSize
		if end > len(candIDs) {
			end = len(candIDs)
		}
		var paid []paidRow
		err := r.db.WithContext(ctx).
			Table("invoice").
			Select("user_id, paid_at, created_at").
			Where("user_id IN ? AND status = ? AND (total_usd_cents > 0 OR total_idr > 0)", candIDs[start:end], model.InvoicePaid).
			Scan(&paid).Error
		if err != nil {
			return nil, fmt.Errorf("memeriksa invoice berbayar pengguna promo: %w", err)
		}
		for _, p := range paid {
			effPaidAt := p.CreatedAt
			if p.PaidAt != nil && !p.PaidAt.IsZero() {
				effPaidAt = *p.PaidAt
			}
			if cand, ok := candidates[p.UserID]; ok && !effPaidAt.Before(cand.RedeemedAt) {
				delete(out, p.UserID)
			}
		}
	}

	return out, nil
}

func (r *pricingRepository) CountRedemptions(ctx context.Context, couponID string) (int64, error) {
	var total int64
	err := r.db.WithContext(ctx).Model(&model.CouponRedemption{}).
		Where("coupon_id = ?", couponID).Count(&total).Error
	if err != nil {
		return 0, fmt.Errorf("menghitung pemakaian kupon: %w", err)
	}
	return total, nil
}

func (r *pricingRepository) CountUserRedemptions(ctx context.Context, couponID, userID string) (int64, error) {
	var total int64
	err := r.db.WithContext(ctx).Model(&model.CouponRedemption{}).
		Where("coupon_id = ? AND user_id = ?", couponID, userID).Count(&total).Error
	if err != nil {
		return 0, fmt.Errorf("menghitung pemakaian kupon pengguna: %w", err)
	}
	return total, nil
}

func (r *pricingRepository) CountUserInvoices(ctx context.Context, userID string) (int64, error) {
	var total int64
	err := r.db.WithContext(ctx).Table("invoice").
		Where("user_id = ? AND status = ?", userID, "paid").Count(&total).Error
	if err != nil {
		return 0, fmt.Errorf("menghitung invoice lunas pengguna: %w", err)
	}
	return total, nil
}

func (r *pricingRepository) CreditBalance(ctx context.Context, userID string) (int64, error) {
	var balance model.CreditBalance
	err := r.db.WithContext(ctx).Where("user_id = ?", userID).Limit(1).Find(&balance).Error
	if err != nil {
		return 0, fmt.Errorf("membaca saldo kredit: %w", err)
	}
	return balance.BalanceUSDCents, nil
}

// ApplyCredit mengubah saldo dan menulis buku besar dalam satu transaksi.
// Saldo negatif ditolak di sini dan oleh CHECK constraint di tabel.
func (r *pricingRepository) ApplyCredit(ctx context.Context, tx *ApplyCreditInput) (int64, error) {
	if tx.DeltaUSDCents == 0 {
		return 0, errors.Join(apperror.ErrBadRequest, errors.New("perubahan kredit tidak boleh nol"))
	}

	var after int64
	err := r.db.WithContext(ctx).Transaction(func(db *gorm.DB) error {
		// Kunci baris agar dua permintaan bersamaan tidak saling menimpa.
		var balance model.CreditBalance
		err := db.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("user_id = ?", tx.UserID).Limit(1).Find(&balance).Error
		if err != nil {
			return err
		}
		current := balance.BalanceUSDCents
		next := current + tx.DeltaUSDCents
		if next < 0 {
			return errors.Join(apperror.ErrBadRequest, errors.New("saldo kredit tidak boleh negatif"))
		}

		now := time.Now().UTC()
		row := &model.CreditBalance{UserID: tx.UserID, BalanceUSDCents: next, UpdatedAt: now}
		if err := db.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "user_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"balance_usd_cents", "updated_at"}),
		}).Create(row).Error; err != nil {
			return fmt.Errorf("menyimpan saldo kredit: %w", err)
		}

		entry := &model.CreditTransaction{
			UserID:               tx.UserID,
			DeltaUSDCents:        tx.DeltaUSDCents,
			BalanceAfterUSDCents: next,
			Kind:                 tx.Kind,
			InvoiceID:            tx.InvoiceID,
			Reason:               tx.Reason,
			ActorID:              tx.ActorID,
			CreatedAt:            now,
		}
		if entry.ID == "" {
			entry.ID = uuid.NewString()
		}
		if err := db.Create(entry).Error; err != nil {
			return fmt.Errorf("menulis buku besar kredit: %w", err)
		}
		after = next
		return nil
	})
	if err != nil {
		return 0, err
	}
	return after, nil
}

// ApplyCreditInput adalah masukan satu perubahan saldo kredit.
type ApplyCreditInput struct {
	UserID        string
	DeltaUSDCents int64
	Kind          string
	InvoiceID     *string
	Reason        string
	ActorID       *string
}

func (r *pricingRepository) CreditHistory(ctx context.Context, userID string, limit int) ([]model.CreditTransaction, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	var rows []model.CreditTransaction
	err := r.db.WithContext(ctx).Where("user_id = ?", userID).
		Order("created_at DESC, id DESC").Limit(limit).Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca buku besar kredit: %w", err)
	}
	return rows, nil
}

func (r *pricingRepository) ListCoupons(ctx context.Context, status string, q string) ([]model.Coupon, error) {
	query := r.db.WithContext(ctx).Model(&model.Coupon{})
	if q != "" {
		query = query.Where("code ILIKE ?", q+"%")
	}
	var rows []model.Coupon
	if err := query.Order("created_at DESC").Limit(500).Find(&rows).Error; err != nil {
		return nil, fmt.Errorf("membaca kupon: %w", err)
	}
	return rows, nil
}

func (r *pricingRepository) SaveCoupon(ctx context.Context, coupon *model.Coupon) error {
	if err := r.db.WithContext(ctx).Save(coupon).Error; err != nil {
		return fmt.Errorf("menyimpan kupon: %w", err)
	}
	return nil
}

func (r *pricingRepository) FindCouponByID(ctx context.Context, id string) (*model.Coupon, error) {
	var coupon model.Coupon
	err := r.db.WithContext(ctx).Where("id = ?", id).First(&coupon).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca kupon: %w", err)
	}
	return &coupon, nil
}

// SaveRedemption mencatat pemakaian kupon satu invoice.
func (r *pricingRepository) SaveRedemption(ctx context.Context, redemption *model.CouponRedemption) error {
	if redemption.ID == "" {
		redemption.ID = uuid.NewString()
	}
	if redemption.RedeemedAt.IsZero() {
		redemption.RedeemedAt = time.Now().UTC()
	}
	if err := r.db.WithContext(ctx).Create(redemption).Error; err != nil {
		return fmt.Errorf("mencatat pemakaian kupon: %w", err)
	}
	return nil
}
