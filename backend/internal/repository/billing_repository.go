package repository

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

type billingRepository struct {
	db *gorm.DB
}

// NewBillingRepository membuat data langganan, invoice, dan pembayaran.
func NewBillingRepository(db *gorm.DB) *billingRepository {
	return &billingRepository{db: db}
}

// RunInTx mengeksekusi fn di dalam satu transaksi database.
func (r *billingRepository) RunInTx(ctx context.Context, fn func(tx BillingStore) error) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return fn(NewBillingStore(tx))
	})
}

// NextInvoiceNumber menyusun nomor unik ILA-YYYYMMDD-XXXXXX memakai crypto/rand
// agar dua checkout serentak tidak pernah berebut angka urutan yang sama.
func (r *billingRepository) NextInvoiceNumber(_ context.Context, at time.Time) (string, error) {
	var raw [3]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", fmt.Errorf("membuat nomor invoice acak: %w", err)
	}
	return "ILA-" + at.UTC().Format("20060102") + "-" + strings.ToUpper(hex.EncodeToString(raw[:])), nil
}

// FindReusablePendingInvoice mencari invoice pending milik pengguna yang masih
// aktif dengan parameter identik agar klik ganda tidak melahirkan tagihan kembar.
func (r *billingRepository) FindReusablePendingInvoice(
	ctx context.Context,
	userID, planCode, paymentMethod, couponCode string,
	minExpiresAt time.Time,
) (*model.Invoice, error) {
	var invoice model.Invoice
	err := r.db.WithContext(ctx).
		Where(
			"user_id = ? AND plan_code = ? AND payment_method = ? AND coupon_code = ? AND status = ? AND expires_at > ? AND (qr_string <> '' OR va_number <> '' OR payment_url <> '')",
			userID, planCode, paymentMethod, couponCode, model.InvoicePending, minExpiresAt,
		).
		Order("created_at DESC").
		Limit(1).
		Find(&invoice).Error
	if err != nil {
		return nil, fmt.Errorf("mencari invoice pending aktif: %w", err)
	}
	if invoice.ID == "" {
		return nil, nil
	}
	return &invoice, nil
}

// FindInvoiceByNumberForUpdate mengunci baris invoice (SELECT ... FOR UPDATE)
// di dalam transaksi agar webhook serentak dan mark-paid admin tidak balapan.
func (r *billingRepository) FindInvoiceByNumberForUpdate(ctx context.Context, number string) (*model.Invoice, error) {
	var invoice model.Invoice
	err := r.db.WithContext(ctx).
		Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("number = ?", number).
		First(&invoice).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("mengunci invoice: %w", err)
	}
	return &invoice, nil
}

// FindInvoiceByIDForUpdate mengunci baris invoice berdasarkan ID di dalam transaksi.
func (r *billingRepository) FindInvoiceByIDForUpdate(ctx context.Context, id string) (*model.Invoice, error) {
	var invoice model.Invoice
	err := r.db.WithContext(ctx).
		Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ?", id).
		First(&invoice).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("mengunci invoice: %w", err)
	}
	return &invoice, nil
}

func (r *billingRepository) CreateInvoice(ctx context.Context, invoice *model.Invoice) error {
	if invoice.ID == "" {
		invoice.ID = uuid.NewString()
	}
	if err := r.db.WithContext(ctx).Create(invoice).Error; err != nil {
		return fmt.Errorf("membuat invoice: %w", err)
	}
	return nil
}

func (r *billingRepository) FindInvoiceByNumber(ctx context.Context, number string) (*model.Invoice, error) {
	var invoice model.Invoice
	err := r.db.WithContext(ctx).Where("number = ?", number).First(&invoice).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca invoice: %w", err)
	}
	return &invoice, nil
}

func (r *billingRepository) FindInvoiceByID(ctx context.Context, id string) (*model.Invoice, error) {
	var invoice model.Invoice
	err := r.db.WithContext(ctx).Where("id = ?", id).First(&invoice).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca invoice: %w", err)
	}
	return &invoice, nil
}

func (r *billingRepository) UpdateInvoice(ctx context.Context, invoice *model.Invoice) error {
	invoice.UpdatedAt = time.Now().UTC()
	if err := r.db.WithContext(ctx).Save(invoice).Error; err != nil {
		return fmt.Errorf("memperbarui invoice: %w", err)
	}
	return nil
}

func (r *billingRepository) ListInvoices(ctx context.Context, userID string, limit int) ([]model.Invoice, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var rows []model.Invoice
	err := r.db.WithContext(ctx).Where("user_id = ?", userID).
		Order("created_at DESC").Limit(limit).Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca riwayat invoice: %w", err)
	}
	return rows, nil
}

// SavePayment menyimpan pembayaran. Nilai balik false berarti webhook ini
// sudah pernah diproses (duplikat), sehingga periode tidak ditambah lagi.
func (r *billingRepository) SavePayment(ctx context.Context, row *model.Payment) (bool, error) {
	if row.ID == "" {
		row.ID = uuid.NewString()
	}
	if row.ReceivedAt.IsZero() {
		row.ReceivedAt = time.Now().UTC()
	}
	res := r.db.WithContext(ctx).Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "gateway"}, {Name: "gateway_txn_id"}},
		DoNothing: true,
	}).Create(row)
	if res.Error != nil {
		return false, fmt.Errorf("menyimpan pembayaran: %w", res.Error)
	}
	return res.RowsAffected > 0, nil
}

func (r *billingRepository) SaveRedemption(ctx context.Context, redemption *model.CouponRedemption) error {
	if redemption.ID == "" {
		redemption.ID = uuid.NewString()
	}
	if err := r.db.WithContext(ctx).Create(redemption).Error; err != nil {
		return fmt.Errorf("mencatat pemakaian kupon: %w", err)
	}
	return nil
}

// DeleteRedemptionByInvoice melepas catatan pemakaian kupon milik invoice yang
// dibatalkan/kedaluwarsa agar pengguna tidak kehilangan voucher saat ganti metode.
func (r *billingRepository) DeleteRedemptionByInvoice(ctx context.Context, invoiceID string) error {
	if strings.TrimSpace(invoiceID) == "" {
		return nil
	}
	if err := r.db.WithContext(ctx).Where("invoice_id = ?", invoiceID).Delete(&model.CouponRedemption{}).Error; err != nil {
		return fmt.Errorf("melepas pemakaian kupon: %w", err)
	}
	return nil
}

// ListPendingInvoicesByUserForUpdate membaca dan mengunci semua invoice pending
// lain milik pengguna (selain excludeInvoiceID) untuk dibatalkan saat ganti metode
// atau saat tagihan lain sudah lunas.
func (r *billingRepository) ListPendingInvoicesByUserForUpdate(ctx context.Context, userID, excludeInvoiceID string) ([]model.Invoice, error) {
	var rows []model.Invoice
	q := r.db.WithContext(ctx).
		Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("user_id = ? AND status = ?", userID, model.InvoicePending)
	if strings.TrimSpace(excludeInvoiceID) != "" {
		q = q.Where("id <> ?", excludeInvoiceID)
	}
	if err := q.Order("created_at DESC").Find(&rows).Error; err != nil {
		return nil, fmt.Errorf("membaca invoice pending pengguna: %w", err)
	}
	return rows, nil
}

func (r *billingRepository) ActiveSubscription(ctx context.Context, userID string) (*model.SubscriptionRecord, error) {
	var row model.SubscriptionRecord
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND status IN ?", userID, []string{model.SubStatusActive, model.SubStatusGrace}).
		Order("current_period_end DESC").Limit(1).Find(&row).Error
	if err != nil {
		return nil, fmt.Errorf("membaca langganan: %w", err)
	}
	if row.ID == "" {
		return nil, nil
	}
	return &row, nil
}

func (r *billingRepository) UpsertSubscription(ctx context.Context, sub *model.SubscriptionRecord) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var existing model.SubscriptionRecord
		err := tx.Where("user_id = ? AND status IN ?", sub.UserID,
			[]string{model.SubStatusActive, model.SubStatusGrace, model.SubStatusPastDue}).
			Order("current_period_end DESC").Limit(1).Find(&existing).Error
		if err != nil {
			return fmt.Errorf("membaca langganan berjalan: %w", err)
		}

		if existing.ID == "" {
			sub.ID = uuid.NewString()
			if sub.CreatedAt.IsZero() {
				sub.CreatedAt = time.Now().UTC()
			}
			sub.UpdatedAt = time.Now().UTC()
			if err := tx.Create(sub).Error; err != nil {
				return fmt.Errorf("membuat langganan: %w", err)
			}
			return nil
		}

		// Pertahankan tanggal mulai periode berjalan ketika pengguna memperpanjang
		// lebih awal (H-7) agar perhitungan prorata bila suatu saat upgrade tetap akurat.
		keepRunningStart := existing.PlanCode == sub.PlanCode &&
			existing.Status == model.SubStatusActive &&
			existing.CurrentPeriodEnd.After(time.Now().UTC()) &&
			sub.CurrentPeriodStart.After(existing.CurrentPeriodStart)
		existing.PlanCode = sub.PlanCode
		existing.Status = sub.Status
		if !keepRunningStart {
			existing.CurrentPeriodStart = sub.CurrentPeriodStart
		}
		existing.CurrentPeriodEnd = sub.CurrentPeriodEnd
		existing.CancelAtPeriodEnd = false
		existing.CanceledAt = nil
		existing.ScheduledPlanCode = ""
		existing.ScheduledAt = nil
		existing.UpdatedAt = time.Now().UTC()
		if err := tx.Save(&existing).Error; err != nil {
			return fmt.Errorf("memperbarui langganan: %w", err)
		}
		return nil
	})
}

// ScheduleDowngrade mencatat rencana pindah ke paket lebih rendah yang mulai
// berlaku setelah periode langganan saat ini selesai (kosongkan planCode untuk batal).
func (r *billingRepository) ScheduleDowngrade(ctx context.Context, userID, planCode string, at time.Time) (*model.SubscriptionRecord, error) {
	var existing model.SubscriptionRecord
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND status = ?", userID, model.SubStatusActive).
		Order("current_period_end DESC").Limit(1).Find(&existing).Error
	if err != nil {
		return nil, fmt.Errorf("membaca langganan aktif: %w", err)
	}
	if existing.ID == "" {
		return nil, apperror.ErrNotFound
	}
	existing.ScheduledPlanCode = planCode
	if planCode == "" {
		existing.ScheduledAt = nil
	} else {
		ts := at.UTC()
		existing.ScheduledAt = &ts
	}
	existing.UpdatedAt = at.UTC()
	if err := r.db.WithContext(ctx).Save(&existing).Error; err != nil {
		return nil, fmt.Errorf("menyimpan jadwal downgrade: %w", err)
	}
	return &existing, nil
}

// LastPaidInvoice membaca invoice lunas terakhir untuk kombinasi user dan paket
// agar prorata upgrade berbasis nilai yang benar-benar dibayar (cegah arbitrase kupon).
func (r *billingRepository) LastPaidInvoice(ctx context.Context, userID, planCode string) (*model.Invoice, error) {
	var inv model.Invoice
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND plan_code = ? AND status = ?", userID, planCode, model.InvoicePaid).
		Order("paid_at DESC, created_at DESC").Limit(1).Find(&inv).Error
	if err != nil {
		return nil, fmt.Errorf("membaca invoice lunas terakhir: %w", err)
	}
	if inv.ID == "" {
		return nil, nil
	}
	return &inv, nil
}

// ExtendTier menaikkan tier pengguna dan menandai Runner agar memuat ulang.
// Tanggal berakhir hanya boleh memanjang: hak yang sudah dibayar tidak boleh
// terpotong oleh pencatatan berikutnya.
func (r *billingRepository) ExtendTier(ctx context.Context, userID, planCode string, start, end time.Time) error {
	currentEnd := time.Time{}
	var row model.User
	if err := r.db.WithContext(ctx).Select("tier_expires_at").Where("id = ?", userID).Limit(1).Find(&row).Error; err != nil {
		return fmt.Errorf("membaca masa berlaku tier: %w", err)
	}
	if row.TierExpiresAt != nil {
		currentEnd = *row.TierExpiresAt
	}

	updates := map[string]any{
		"tier":            planCode,
		"tier_started_at": start,
		"grace_until":     nil,
		"runner_dirty_at": time.Now().UTC(),
	}
	if end.After(currentEnd) {
		updates["tier_expires_at"] = end
	}
	if err := r.db.WithContext(ctx).Model(&model.User{}).Where("id = ?", userID).Updates(updates).Error; err != nil {
		return fmt.Errorf("memperpanjang tier: %w", err)
	}
	return nil
}

// StartGrace memindahkan langganan aktif yang sudah lewat masa berlaku ke
// masa tenggang 3 hari. Tier belum turun: entry baru yang diblokir Runner.
func (r *billingRepository) StartGrace(ctx context.Context, at time.Time) ([]string, error) {
	var rows []model.SubscriptionRecord
	err := r.db.WithContext(ctx).
		Where("status = ? AND current_period_end <= ?", model.SubStatusActive, at).
		Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca langganan kedaluwarsa: %w", err)
	}

	ids := make([]string, 0, len(rows))
	graceUntil := at.AddDate(0, 0, 3)
	for _, row := range rows {
		if err := r.db.WithContext(ctx).Model(&model.SubscriptionRecord{}).
			Where("id = ?", row.ID).Update("status", model.SubStatusGrace).Error; err != nil {
			return nil, fmt.Errorf("memasuki masa tenggang: %w", err)
		}
		if err := r.db.WithContext(ctx).Model(&model.User{}).Where("id = ? AND tier <> ?", row.UserID, model.TierPioneer).
			Updates(map[string]any{"grace_until": graceUntil}).Error; err != nil {
			return nil, fmt.Errorf("menandai masa tenggang pengguna: %w", err)
		}
		ids = append(ids, row.UserID)
	}
	return ids, nil
}

// DowngradeExpired menurunkan tier setelah masa tenggang habis.
// Posisi berjalan TIDAK disentuh: SL dan TP tetap di broker (plans/08 §7.1).
func (r *billingRepository) DowngradeExpired(ctx context.Context, at time.Time) ([]string, error) {
	var rows []model.SubscriptionRecord
	err := r.db.WithContext(ctx).
		Where("status = ? AND current_period_end <= ?", model.SubStatusGrace, at.AddDate(0, 0, -3)).
		Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca masa tenggang habis: %w", err)
	}

	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		if err := r.db.WithContext(ctx).Model(&model.SubscriptionRecord{}).
			Where("id = ?", row.ID).Update("status", model.SubStatusPastDue).Error; err != nil {
			return nil, fmt.Errorf("menutup langganan: %w", err)
		}
		res := r.db.WithContext(ctx).Model(&model.User{}).Where("id = ? AND tier <> ?", row.UserID, model.TierPioneer).
			Updates(map[string]any{
				"tier":            model.TierFree,
				"tier_expires_at": nil,
				"grace_until":     nil,
				"runner_dirty_at": time.Now().UTC(),
			})
		if res.Error != nil {
			return nil, fmt.Errorf("menurunkan tier: %w", res.Error)
		}
		if res.RowsAffected > 0 {
			ids = append(ids, row.UserID)
		}
	}

	// Turunkan juga akun dengan tier berdurasi (mis. undangan atau ubah tier manual)
	// yang tidak terikat langganan aktif/tenggang saat tier_expires_at sudah lewat.
	var expiredUsers []model.User
	subActiveOrGrace := r.db.WithContext(ctx).Model(&model.SubscriptionRecord{}).
		Select("user_id").
		Where("status IN ?", []string{model.SubStatusActive, model.SubStatusGrace})
	if err := r.db.WithContext(ctx).
		Select("id").
		Where("tier NOT IN ? AND tier_expires_at IS NOT NULL AND tier_expires_at <= ? AND id NOT IN (?)",
			[]string{model.TierFree, model.TierPioneer}, at, subActiveOrGrace).
		Find(&expiredUsers).Error; err != nil {
		return nil, fmt.Errorf("membaca akun tier kedaluwarsa: %w", err)
	}
	for _, u := range expiredUsers {
		res := r.db.WithContext(ctx).Model(&model.User{}).
			Where("id = ? AND tier NOT IN ?", u.ID, []string{model.TierFree, model.TierPioneer}).
			Updates(map[string]any{
				"tier":            model.TierFree,
				"tier_expires_at": nil,
				"grace_until":     nil,
				"runner_dirty_at": time.Now().UTC(),
			})
		if res.Error != nil {
			return nil, fmt.Errorf("menurunkan tier akun kedaluwarsa: %w", res.Error)
		}
		if res.RowsAffected > 0 {
			ids = append(ids, u.ID)
		}
	}
	return ids, nil
}

// ApplyCredit meneruskan perubahan saldo ke repository harga agar buku besar
// tetap ditulis oleh satu jalur yang sama.
func (r *billingRepository) ApplyCredit(ctx context.Context, input *ApplyCreditInput) (int64, error) {
	return NewPricingRepository(r.db).ApplyCredit(ctx, input)
}

// FindPlan mencari paket; dibutuhkan billing sebelum menyusun invoice.
func (r *billingRepository) FindPlan(ctx context.Context, code string) (*model.Plan, error) {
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

// CreditBalance membaca saldo kredit pengguna.
func (r *billingRepository) CreditBalance(ctx context.Context, userID string) (int64, error) {
	var row model.CreditBalance
	if err := r.db.WithContext(ctx).Where("user_id = ?", userID).Limit(1).Find(&row).Error; err != nil {
		return 0, fmt.Errorf("membaca saldo kredit: %w", err)
	}
	return row.BalanceUSDCents, nil
}

// FindCouponByCode mencari kupon untuk dicatat pemakaiannya saat invoice terbit.
func (r *billingRepository) FindCouponByCode(ctx context.Context, code string) (*model.Coupon, error) {
	var row model.Coupon
	err := r.db.WithContext(ctx).Where("code = ?", code).First(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca kupon: %w", err)
	}
	return &row, nil
}

// InvoiceUserBrief adalah identitas ringkas pemilik tagihan untuk daftar invoice admin.
type InvoiceUserBrief struct {
	ID    string `gorm:"column:id"`
	Name  string `gorm:"column:name"`
	Email string `gorm:"column:email"`
}

func (r *billingRepository) applyAdminInvoiceSearch(ctx context.Context, query *gorm.DB, q string) *gorm.DB {
	q = strings.TrimSpace(q)
	if q == "" {
		return query
	}
	like := "%" + strings.ToLower(q) + "%"
	userSubquery := r.db.WithContext(ctx).Model(&model.User{}).Select("id").
		Where("LOWER(email) LIKE ? OR LOWER(name) LIKE ?", like, like)
	return query.Where("LOWER(number) LIKE ? OR user_id = ? OR user_id IN (?)", like, q, userSubquery)
}

// ListInvoicesByStatus membaca tagihan lintas pengguna untuk panel admin.
// q mencocokkan nomor invoice, id pengguna, email, atau nama pengguna.
func (r *billingRepository) ListInvoicesByStatus(ctx context.Context, status, q string, limit int) ([]model.Invoice, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	query := r.db.WithContext(ctx).Model(&model.Invoice{})
	if status != "" {
		query = query.Where("status = ?", status)
	}
	query = r.applyAdminInvoiceSearch(ctx, query, q)

	var rows []model.Invoice
	if err := query.Order("created_at DESC").Limit(limit).Find(&rows).Error; err != nil {
		return nil, fmt.Errorf("membaca daftar invoice: %w", err)
	}
	return rows, nil
}

// ListInvoicesByStatusPaged membaca tagihan lintas pengguna dengan COUNT + LIMIT/OFFSET.
func (r *billingRepository) ListInvoicesByStatusPaged(ctx context.Context, status, q string, limit, offset int) ([]model.Invoice, int64, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	if offset < 0 {
		offset = 0
	}
	query := r.db.WithContext(ctx).Model(&model.Invoice{})
	if status != "" {
		query = query.Where("status = ?", status)
	}
	query = r.applyAdminInvoiceSearch(ctx, query, q)

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, fmt.Errorf("menghitung daftar invoice: %w", err)
	}

	var rows []model.Invoice
	if err := query.Order("created_at DESC").Limit(limit).Offset(offset).Find(&rows).Error; err != nil {
		return nil, 0, fmt.Errorf("membaca daftar invoice: %w", err)
	}
	return rows, total, nil
}

// FindInvoiceUsersByIDs membaca nama dan email pemilik tagihan dalam satu query batch.
func (r *billingRepository) FindInvoiceUsersByIDs(ctx context.Context, userIDs []string) (map[string]InvoiceUserBrief, error) {
	out := make(map[string]InvoiceUserBrief, len(userIDs))
	if len(userIDs) == 0 {
		return out, nil
	}
	var rows []InvoiceUserBrief
	err := r.db.WithContext(ctx).Model(&model.User{}).
		Select("id, name, email").
		Where("id IN ?", userIDs).
		Scan(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca pemilik invoice: %w", err)
	}
	for _, row := range rows {
		out[row.ID] = row
	}
	return out, nil
}

// FindLatestPaymentsByInvoiceIDs mengambil ID pembayaran terbaru untuk tiap invoice
// dalam satu query batch agar panel admin dapat mengisi payment_id refund otomatis.
func (r *billingRepository) FindLatestPaymentsByInvoiceIDs(ctx context.Context, invoiceIDs []string) (map[string]string, error) {
	out := make(map[string]string, len(invoiceIDs))
	if len(invoiceIDs) == 0 {
		return out, nil
	}
	var rows []struct {
		ID        string
		InvoiceID string
	}
	err := r.db.WithContext(ctx).Model(&model.Payment{}).
		Select("id, invoice_id").
		Where("invoice_id IN ?", invoiceIDs).
		Order("created_at ASC").
		Scan(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca pembayaran invoice: %w", err)
	}
	for _, row := range rows {
		out[row.InvoiceID] = row.ID
	}
	return out, nil
}

// RefundedAmount menjumlahkan refund yang sudah tercatat untuk satu pembayaran.
func (r *billingRepository) RefundedAmount(ctx context.Context, paymentID string) (int64, error) {
	var total struct{ Sum int64 }
	err := r.db.WithContext(ctx).Model(&model.Refund{}).
		Select("COALESCE(SUM(amount_usd_cents), 0) AS sum").
		Where("payment_id = ?", paymentID).Scan(&total).Error
	if err != nil {
		return 0, fmt.Errorf("menghitung refund: %w", err)
	}
	return total.Sum, nil
}

// ExpireOverdue menandai invoice pending yang sudah lewat tenggat.
// Tanpa ini daftar tagihan menumpuk dan laporan menghitung tagihan yang mati.
func (r *billingRepository) ExpireOverdue(ctx context.Context, at time.Time) (int64, error) {
	res := r.db.WithContext(ctx).Model(&model.Invoice{}).
		Where("status = ? AND expires_at <= ?", model.InvoicePending, at).
		Update("status", model.InvoiceExpired)
	if res.Error != nil {
		return 0, fmt.Errorf("menandai invoice kedaluwarsa: %w", res.Error)
	}
	return res.RowsAffected, nil
}

func (r *billingRepository) AddRefund(ctx context.Context, row *model.Refund) error {
	if row.ID == "" {
		row.ID = uuid.NewString()
	}
	if row.CreatedAt.IsZero() {
		row.CreatedAt = time.Now().UTC()
	}
	if err := r.db.WithContext(ctx).Create(row).Error; err != nil {
		return fmt.Errorf("mencatat refund: %w", err)
	}
	return nil
}
