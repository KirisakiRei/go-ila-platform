package service

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"strconv"
	"strings"
	"time"

	"ila/backend/internal/audit"
	"ila/backend/internal/dto"
	"ila/backend/internal/fx"
	"ila/backend/internal/model"
	"ila/backend/internal/payment"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

// CreditCodes membaca daftar voucher saldo beserta pemakaiannya.
func (s *adminBillingService) CreditCodes(ctx context.Context, status, q string) ([]dto.CreditCodeItem, error) {
	rows, err := s.store.ListCreditCodes(ctx, status, q, 100)
	if err != nil {
		return nil, err
	}
	now := s.now()
	out := make([]dto.CreditCodeItem, 0, len(rows))
	for _, row := range rows {
		used, err := s.store.CountCreditRedemptions(ctx, row.ID)
		if err != nil {
			return nil, err
		}
		out = append(out, toCreditCodeItem(row, used, now))
	}
	return out, nil
}

// CreateCreditCode membuat voucher saldo baru.
func (s *adminBillingService) CreateCreditCode(ctx context.Context, actor AdminActor, req dto.CreditCodeRequest) (*dto.CreditCodeItem, error) {
	code := strings.ToUpper(strings.TrimSpace(req.Code))
	if code == "" {
		return nil, validation("kode kredit wajib diisi")
	}

	startsAt, err := time.Parse(time.RFC3339, req.StartsAt)
	if err != nil {
		return nil, validation("tanggal mulai harus format RFC3339")
	}
	endsAt, err := time.Parse(time.RFC3339, req.EndsAt)
	if err != nil {
		return nil, validation("tanggal akhir harus format RFC3339")
	}
	if !endsAt.After(startsAt) {
		return nil, validation("tanggal akhir harus setelah tanggal mulai")
	}
	// Kode berlaku paling lama setahun: tujuan voucher adalah kampanye singkat,
	// bukan kewajiban terbuka tanpa batas.
	if endsAt.Sub(startsAt) > 366*24*time.Hour {
		return nil, validation("masa berlaku kode kredit maksimal satu tahun")
	}

	maxPerUser := req.MaxPerUser
	if maxPerUser <= 0 {
		maxPerUser = 1
	}
	maxRedemptions := req.MaxRedemptions
	if maxRedemptions <= 0 {
		maxRedemptions = 1
	}

	row := &model.CreditCode{
		Code: code, AmountUSDCents: req.AmountUSDCents,
		MaxRedemptions: maxRedemptions, MaxPerUser: maxPerUser,
		StartsAt: startsAt.UTC(), EndsAt: endsAt.UTC(),
		IsActive: true, CreatedBy: actor.ID, CreatedAt: s.now(),
	}
	if err := s.store.CreateCreditCode(ctx, row); err != nil {
		if errors.Is(err, apperror.ErrAlreadyExists) {
			return nil, errors.Join(apperror.ErrConflict, errors.New("kode kredit sudah dipakai"))
		}
		return nil, err
	}
	if err := s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.CreditAdjust,
		TargetType: "credit_code", TargetID: row.ID, Reason: req.Reason,
		RequestID: actor.RequestID,
		After:     map[string]any{"code": row.Code, "amount_usd_cents": row.AmountUSDCents, "max_redemptions": row.MaxRedemptions},
	}); err != nil {
		return nil, err
	}

	item := toCreditCodeItem(*row, 0, s.now())
	return &item, nil
}

// DisableCreditCode menghentikan kode tanpa menghapus riwayat penukarannya.
func (s *adminBillingService) DisableCreditCode(ctx context.Context, actor AdminActor, id, reason string) error {
	row, err := s.store.FindCreditCodeByID(ctx, id)
	if err != nil {
		return err
	}
	if !row.IsActive {
		return nil
	}
	if err := s.store.SetCreditCodeActive(ctx, id, false); err != nil {
		return err
	}
	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.CreditAdjust,
		TargetType: "credit_code", TargetID: id, Reason: reason, RequestID: actor.RequestID,
		Before: map[string]any{"is_active": true},
		After:  map[string]any{"is_active": false},
	})
}

// InvoicesPaged membaca tagihan lintas pengguna secara terpaginasi.
func (s *adminBillingService) InvoicesPaged(ctx context.Context, status, q string, page dto.PaginationQuery) ([]dto.AdminInvoiceItem, dto.PaginationMeta, error) {
	var (
		rows  []model.Invoice
		total int64
		err   error
	)
	if paged, ok := s.store.(interface {
		ListInvoicesByStatusPaged(ctx context.Context, status, q string, limit, offset int) ([]model.Invoice, int64, error)
	}); ok {
		rows, total, err = paged.ListInvoicesByStatusPaged(ctx, status, q, page.PerPage, page.Offset())
		if err != nil {
			return nil, dto.PaginationMeta{}, err
		}
	} else {
		all, err := s.store.ListInvoicesByStatus(ctx, status, q, 500)
		if err != nil {
			return nil, dto.PaginationMeta{}, err
		}
		total = int64(len(all))
		start := page.Offset()
		if start < len(all) {
			end := start + page.PerPage
			if end > len(all) {
				end = len(all)
			}
			rows = all[start:end]
		}
	}

	items := s.mapAdminInvoices(ctx, rows)
	return items, dto.NewPaginationMeta(page, total), nil
}

func (s *adminBillingService) mapAdminInvoices(ctx context.Context, rows []model.Invoice) []dto.AdminInvoiceItem {
	paymentByInvoice := map[string]string{}
	if loader, ok := s.store.(interface {
		FindLatestPaymentsByInvoiceIDs(ctx context.Context, invoiceIDs []string) (map[string]string, error)
	}); ok && len(rows) > 0 {
		ids := make([]string, 0, len(rows))
		for _, row := range rows {
			ids = append(ids, row.ID)
		}
		if loaded, err := loader.FindLatestPaymentsByInvoiceIDs(ctx, ids); err == nil {
			paymentByInvoice = loaded
		}
	}

	userByID := map[string]repository.InvoiceUserBrief{}
	if loader, ok := s.store.(interface {
		FindInvoiceUsersByIDs(ctx context.Context, userIDs []string) (map[string]repository.InvoiceUserBrief, error)
	}); ok && len(rows) > 0 {
		seen := make(map[string]struct{}, len(rows))
		userIDs := make([]string, 0, len(rows))
		for _, row := range rows {
			if row.UserID == "" {
				continue
			}
			if _, exists := seen[row.UserID]; !exists {
				seen[row.UserID] = struct{}{}
				userIDs = append(userIDs, row.UserID)
			}
		}
		if loaded, err := loader.FindInvoiceUsersByIDs(ctx, userIDs); err == nil {
			userByID = loaded
		}
	}

	out := make([]dto.AdminInvoiceItem, 0, len(rows))
	for _, row := range rows {
		owner := userByID[row.UserID]
		item := dto.AdminInvoiceItem{
			ID: row.ID, Number: row.Number, UserID: row.UserID,
			UserName: owner.Name, UserEmail: owner.Email,
			PlanCode: row.PlanCode, BillingAction: row.BillingAction,
			ReplacedPlanCode: row.ReplacedPlanCode,
			Rail: row.Rail, PayableCurrency: row.PayableCurrency,
			AmountUSDCents: row.AmountUSDCents, ProrationUSDCents: row.ProrationUSDCents,
			DiscountUSDCents: row.DiscountUSDCents, CreditUSDCents: row.CreditUSDCents,
			TotalUSDCents: row.TotalUSDCents, FXRate: row.FXRate,
			AmountIDR: row.AmountIDR, DiscountIDR: row.DiscountIDR,
			CreditIDR: row.CreditIDR, FeeIDR: row.FeeIDR, TotalIDR: row.TotalIDR,
			Status: row.Status, CouponCode: row.CouponCode,
			Gateway: row.Gateway, GatewayRef: row.GatewayRef,
			PaymentMethod: row.PaymentMethod, PaymentURL: row.PaymentURL,
			VANumber: row.VANumber, PaymentID: paymentByInvoice[row.ID],
			PeriodStart: dto.NewTimePair(row.PeriodStart),
			PeriodEnd:   dto.NewTimePair(row.PeriodEnd), CreatedAt: dto.NewTimePair(row.CreatedAt),
			ExpiresAt: dto.NewTimePair(row.ExpiresAt),
		}
		if row.PaidAt != nil {
			pair := dto.NewTimePair(*row.PaidAt)
			item.PaidAt = &pair
		}
		out = append(out, item)
	}
	return out
}

// Invoices membaca tagihan seluruh pengguna untuk panel admin.
func (s *adminBillingService) Invoices(ctx context.Context, status, q string, limit int) ([]dto.AdminInvoiceItem, error) {
	rows, err := s.store.ListInvoicesByStatus(ctx, status, q, limit)
	if err != nil {
		return nil, err
	}
	return s.mapAdminInvoices(ctx, rows), nil
}

// MarkInvoicePaid mencatat pembayaran manual (transfer bank) sebagai lunas.
//
// Ini satu-satunya jalur di mana admin bisa memberi hak paket tanpa webhook,
// jadi alasannya wajib diisi dan seluruh aksinya tercatat di audit.
func (s *adminBillingService) MarkInvoicePaid(ctx context.Context, actor AdminActor, id string, req dto.ManualPaymentRequest) error {
	if err := ValidateReason(audit.InvoiceMarkPaid, req.Note); err != nil {
		return err
	}

	now := s.now()
	var (
		paidNumber string
		paidPlan   string
		paidUserID string
		paidStart  time.Time
		paidEnd    time.Time
		activated  bool
	)

	applyManual := func(store billingStore, extendInTx bool) error {
		var (
			invoice *model.Invoice
			err     error
		)
		if locker, ok := store.(interface {
			FindInvoiceByIDForUpdate(ctx context.Context, id string) (*model.Invoice, error)
		}); ok {
			invoice, err = locker.FindInvoiceByIDForUpdate(ctx, id)
		} else {
			invoice, err = store.FindInvoiceByID(ctx, id)
		}
		if err != nil {
			return err
		}
		if invoice.Status == model.InvoicePaid {
			return errors.Join(apperror.ErrConflict, errors.New("invoice sudah lunas"))
		}
		if invoice.Status == model.InvoiceRefunded || invoice.Status == model.InvoiceCancelled {
			return errors.Join(apperror.ErrConflict, errors.New("invoice tidak dapat dilunasi pada status ini"))
		}
		// Tagihan yang sudah lewat tenggat diterbitkan ulang, bukan dilunasi:
		// periode yang tercatat di invoice lama sudah tidak berlaku.
		if invoice.Status == model.InvoiceExpired || (!invoice.ExpiresAt.IsZero() && now.After(invoice.ExpiresAt)) {
			return errors.Join(apperror.ErrConflict, errors.New("invoice sudah kedaluwarsa; terbitkan tagihan baru"))
		}
		// Nominal manual tidak boleh kurang dari tagihan: kekurangan bayar tetap
		// ditolak seperti pada webhook.
		if req.AmountUSDCents < invoice.TotalUSDCents {
			return validation("nominal pembayaran kurang dari total tagihan")
		}
		txnID := "manual-" + invoice.Number
		if _, err := store.SavePayment(ctx, &model.Payment{
			InvoiceID: invoice.ID, Gateway: "manual",
			GatewayTxnID: txnID, AmountUSDCents: req.AmountUSDCents, Currency: "USD",
			Status: model.InvoicePaid, SignatureValid: false,
			RawPayload: truncateNote(req.Note), ReceivedAt: now,
		}); err != nil {
			return err
		}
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
		invoice.Gateway = "manual"
		invoice.GatewayRef = txnID
		invoice.PeriodStart = start
		invoice.PeriodEnd = end
		invoice.UpdatedAt = now
		if err := store.UpdateInvoice(ctx, invoice); err != nil {
			return err
		}
		paidNumber = invoice.Number
		paidPlan = invoice.PlanCode
		paidUserID = invoice.UserID
		paidStart = start
		paidEnd = end

		if extendInTx {
			if txStore, ok := store.(repository.BillingStore); ok {
				if err := txStore.ExtendTier(ctx, invoice.UserID, invoice.PlanCode, start, end); err != nil {
					return err
				}
				if err := txStore.UpsertSubscription(ctx, &model.SubscriptionRecord{
					UserID: invoice.UserID, PlanCode: invoice.PlanCode, Status: model.SubStatusActive,
					CurrentPeriodStart: start, CurrentPeriodEnd: end,
					CreatedAt: now, UpdatedAt: now,
				}); err != nil {
					return err
				}
				activated = true
			}
		}
		return nil
	}

	if txCapable, ok := s.store.(repository.BillingTx); ok {
		if err := txCapable.RunInTx(ctx, func(tx repository.BillingStore) error {
			return applyManual(tx, true)
		}); err != nil {
			return err
		}
	} else {
		if err := applyManual(s.store, false); err != nil {
			return err
		}
	}

	if !activated {
		if err := s.subsaver.ActivatePlan(ctx, paidUserID, paidPlan, paidStart, paidEnd); err != nil {
			return err
		}
	}

	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.InvoiceMarkPaid,
		TargetType: "invoice", TargetID: id, Reason: req.Note, RequestID: actor.RequestID,
		Before: map[string]any{"status": model.InvoicePending},
		After: map[string]any{
			"status": model.InvoicePaid, "amount_usd_cents": req.AmountUSDCents,
			"number": paidNumber, "plan": paidPlan, "user_id": paidUserID,
		},
	})
}

// RefundPayment mencatat pengembalian dana manual.
//
// Refund tidak menurunkan tier secara otomatis: keputusan mencabut akses
// adalah keputusan bisnis terpisah dan dilakukan lewat ubah tier.
func (s *adminBillingService) RefundPayment(ctx context.Context, actor AdminActor, invoiceID string, req dto.RefundRequest) error {
	if err := ValidateReason(audit.RefundCreate, req.Reason); err != nil {
		return err
	}
	if req.AmountUSDCents <= 0 {
		return validation("nominal refund harus lebih dari nol")
	}
	paymentID := strings.TrimSpace(req.PaymentID)
	if paymentID == "" {
		return validation("pembayaran yang direfund wajib dipilih")
	}

	type refundStore interface {
		FindInvoiceByID(ctx context.Context, id string) (*model.Invoice, error)
		RefundedAmount(ctx context.Context, paymentID string) (int64, error)
		AddRefund(ctx context.Context, refund *model.Refund) error
		UpdateInvoice(ctx context.Context, invoice *model.Invoice) error
	}
	type invoiceIDLocker interface {
		FindInvoiceByIDForUpdate(ctx context.Context, id string) (*model.Invoice, error)
	}

	var (
		recordedRefund *model.Refund
		finalStatus    string
	)
	applyRefund := func(store refundStore) error {
		var (
			invoice *model.Invoice
			err     error
		)
		if locker, ok := store.(invoiceIDLocker); ok {
			invoice, err = locker.FindInvoiceByIDForUpdate(ctx, invoiceID)
		} else {
			invoice, err = store.FindInvoiceByID(ctx, invoiceID)
		}
		if err != nil {
			return err
		}
		if invoice.Status != model.InvoicePaid && invoice.Status != model.InvoiceRefunded {
			return errors.Join(apperror.ErrConflict, errors.New("hanya invoice lunas yang dapat direfund"))
		}

		// Total refund tidak boleh melebihi nilai yang benar-benar dibayar.
		refunded, err := store.RefundedAmount(ctx, paymentID)
		if err != nil {
			return err
		}
		if refunded+req.AmountUSDCents > invoice.TotalUSDCents {
			return validation("total refund melebihi nilai pembayaran")
		}

		refund := &model.Refund{
			PaymentID: paymentID, AmountUSDCents: req.AmountUSDCents, Reason: req.Reason,
			ActorID: actor.ID, GatewayRef: strings.TrimSpace(req.GatewayRef),
			Status: "pending", CreatedAt: s.now(),
		}

		// Penyedia yang punya API refund dijalankan lebih dulu. Bila gagal, tidak
		// ada catatan refund sama sekali sehingga laporan tidak mengklaim dana
		// kembali padahal tidak.
		if s.gateway != nil {
			if err := s.gateway.RequestRefund(ctx, paymentID, req.AmountUSDCents, req.Reason); err != nil {
				return errors.Join(apperror.ErrServiceUnavailable, errors.New("gateway menolak refund: "), err)
			}
		}

		if err := store.AddRefund(ctx, refund); err != nil {
			return err
		}

		if refunded+req.AmountUSDCents == invoice.TotalUSDCents {
			invoice.Status = model.InvoiceRefunded
			invoice.UpdatedAt = s.now()
			if err := store.UpdateInvoice(ctx, invoice); err != nil {
				return err
			}
		}
		recordedRefund = refund
		finalStatus = invoice.Status
		return nil
	}

	if txCapable, ok := s.store.(repository.BillingTx); ok {
		if err := txCapable.RunInTx(ctx, func(tx repository.BillingStore) error {
			return applyRefund(tx)
		}); err != nil {
			return err
		}
	} else {
		if err := applyRefund(s.store); err != nil {
			return err
		}
	}

	return s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.RefundCreate,
		TargetType: "invoice", TargetID: invoiceID, Reason: req.Reason, RequestID: actor.RequestID,
		After: map[string]any{
			"refund_usd_cents": recordedRefund.AmountUSDCents, "payment_id": paymentID,
			"gateway_ref": recordedRefund.GatewayRef, "invoice_status": finalStatus,
		},
	})
}

// toCreditCodeItem menentukan status voucher dari waktu dan pemakaiannya.
func toCreditCodeItem(row model.CreditCode, used int64, now time.Time) dto.CreditCodeItem {
	status := "active"
	switch {
	case !row.IsActive:
		status = "disabled"
	case now.After(row.EndsAt):
		status = "expired"
	case now.Before(row.StartsAt):
		status = "scheduled"
	case row.MaxRedemptions > 0 && used >= int64(row.MaxRedemptions):
		status = "exhausted"
	}
	return dto.CreditCodeItem{
		ID: row.ID, Code: row.Code, AmountUSDCents: row.AmountUSDCents,
		MaxRedemptions: row.MaxRedemptions, MaxPerUser: row.MaxPerUser,
		StartsAt: dto.NewTimePair(row.StartsAt), EndsAt: dto.NewTimePair(row.EndsAt),
		IsActive: row.IsActive, Redeemed: used, Status: status,
	}
}

func truncateNote(note string) string {
	if len(note) > 500 {
		return note[:500]
	}
	return note
}

func (s *adminBillingService) fiatGateway() payment.Gateway {
	if s.registry != nil && s.registry.Fiat != nil {
		return s.registry.Fiat
	}
	if gw, ok := s.gateway.(payment.Gateway); ok {
		return gw
	}
	return payment.NewManual()
}

func (s *adminBillingService) cryptoGateway() payment.Gateway {
	if s.registry != nil && s.registry.Crypto != nil {
		return s.registry.Crypto
	}
	return payment.NewManual()
}

// PaymentGatewayOverview menampilkan ringkasan gateway aktif (Fiat & Crypto),
// kurs USD->IDR live, dan daftar metode beserta biaya layanan di panel admin.
func (s *adminBillingService) PaymentGatewayOverview(ctx context.Context, amountUSDCents int64) (*dto.AdminGatewayOverview, error) {
	if amountUSDCents <= 0 {
		amountUSDCents = 300
	}
	fiatGw := s.fiatGateway()
	cryptoGw := s.cryptoGateway()

	fiatStatus := &dto.AdminRailStatus{
		Rail:     payment.RailFiat,
		Provider: fiatGw.Name(),
		Env:      "none",
	}
	if duitku, ok := fiatGw.(*payment.Duitku); ok {
		fiatStatus.Env = duitku.Env
		fiatStatus.Ready = duitku.Ready()
		fiatStatus.IsSandbox = duitku.IsSandbox()
		fiatStatus.CallbackURL = duitku.CallbackURL
	}

	cryptoStatus := &dto.AdminRailStatus{
		Rail:     payment.RailCrypto,
		Provider: cryptoGw.Name(),
		Env:      "none",
	}
	if oxa, ok := cryptoGw.(*payment.OxaPay); ok {
		if oxa.IsSandbox() {
			cryptoStatus.Env = "sandbox"
		} else {
			cryptoStatus.Env = "production"
		}
		cryptoStatus.Ready = oxa.Ready()
		cryptoStatus.IsSandbox = oxa.IsSandbox()
		cryptoStatus.CallbackURL = oxa.CallbackURL
	}

	var fxRate float64
	var fxSource string
	amountIDR := amountUSDCents * 165
	if s.fx != nil {
		if q, err := s.fx.USDToIDR(ctx); err == nil && q.Rate > 0 {
			fxRate = q.Rate
			fxSource = q.Source
			amountIDR = fx.ConvertUSDCentsToIDR(amountUSDCents, q.Rate, 500)
		}
	}

	out := &dto.AdminGatewayOverview{
		Provider:    fiatStatus.Provider,
		Env:         fiatStatus.Env,
		Ready:       fiatStatus.Ready,
		IsSandbox:   fiatStatus.IsSandbox,
		CallbackURL: fiatStatus.CallbackURL,
		FXRate:      fxRate,
		FXSource:    fxSource,
		Fiat:        fiatStatus,
		Crypto:      cryptoStatus,
		Methods:     []payment.PaymentMethodOption{},
	}

	if s.registry != nil {
		methods, err := s.registry.ListPaymentMethods(ctx, amountIDR)
		if err != nil {
			return nil, err
		}
		out.Methods = methods
	} else if lister, ok := fiatGw.(payment.MethodLister); ok {
		methods, err := lister.ListPaymentMethods(ctx, amountIDR)
		if err != nil {
			return nil, err
		}
		out.Methods = methods
	}
	return out, nil
}

// CreateSandboxPayment membuat satu transaksi uji coba ke Duitku Sandbox atau
// OxaPay Sandbox dari dashboard admin tanpa menyentuh tabel invoice pelanggan
// dan selalu menolak bila rail tujuan berada di mode produksi.
func (s *adminBillingService) CreateSandboxPayment(ctx context.Context, actor AdminActor, req dto.AdminSandboxCheckoutRequest) (*dto.CheckoutResult, error) {
	method := strings.ToUpper(strings.TrimSpace(req.PaymentMethod))
	rail := strings.ToLower(strings.TrimSpace(req.Rail))
	if rail == "" {
		rail = payment.ResolveRail(method)
	}

	var raw [3]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return nil, err
	}
	now := s.now()
	email := strings.TrimSpace(req.CustomerEmail)
	if email == "" {
		email = "sandbox-admin@ilatrading.com"
	}
	name := strings.TrimSpace(req.CustomerName)
	if name == "" {
		name = "Admin Sandbox ILA"
	}

	if rail == payment.RailCrypto {
		oxa, ok := s.cryptoGateway().(*payment.OxaPay)
		if !ok || !oxa.IsSandbox() {
			return nil, errors.Join(apperror.ErrForbidden, errors.New("simulasi crypto hanya diizinkan saat gateway OxaPay berada di mode sandbox"))
		}
		if !oxa.Ready() {
			return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("kredensial OxaPay sandbox belum lengkap"))
		}
		amountUSDCents := req.AmountUSDCents
		if amountUSDCents <= 0 {
			amountUSDCents = 300
		}
		orderID := "ILA-SBX-CRYPTO-" + now.Format("20060102") + "-" + strings.ToUpper(hex.EncodeToString(raw[:]))
		txn, err := oxa.CreateDirectTransaction(ctx, payment.CreateInput{
			InvoiceNumber:  orderID,
			AmountUSDCents: amountUSDCents,
			PaymentMethod:  method,
			CustomerEmail:  email,
			CustomerName:   name,
			ProductDetails: "Uji Coba Sandbox Crypto ILA (" + method + ")",
		})
		if err != nil {
			return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("gagal membuat transaksi sandbox OxaPay"), err)
		}
		if err := s.audit.Record(ctx, AuditEntry{
			ActorID: actor.ID, Action: audit.InvoiceCreate,
			TargetType: "sandbox_payment", TargetID: orderID,
			Reason:    "tes sandbox payment gateway crypto dari panel admin",
			RequestID: actor.RequestID,
			After: map[string]any{
				"rail": payment.RailCrypto, "order_id": orderID, "reference": txn.Reference,
				"amount_usd_cents": amountUSDCents, "payment_method": txn.PaymentMethod,
			},
		}); err != nil {
			return nil, err
		}
		return &dto.CheckoutResult{
			InvoiceNumber:   orderID,
			Rail:            payment.RailCrypto,
			PayableCurrency: "USD",
			TotalUSDCents:   amountUSDCents,
			PaymentMethod:   txn.PaymentMethod,
			Reference:       txn.Reference,
			PaymentURL:      txn.PaymentURL,
			ExpiresAt:       dto.NewTimePair(txn.ExpiresAt),
			Status:          model.InvoicePending,
		}, nil
	}

	duitku, ok := s.fiatGateway().(*payment.Duitku)
	if !ok || !duitku.IsSandbox() {
		return nil, errors.Join(apperror.ErrForbidden, errors.New("simulasi hanya diizinkan saat gateway Duitku berada di mode sandbox"))
	}
	if !duitku.Ready() {
		return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("kredensial Duitku sandbox belum lengkap"))
	}
	amountUSDCents := req.AmountUSDCents
	amountIDR := req.AmountIDR
	var fxRate float64
	if amountIDR <= 0 {
		if amountUSDCents <= 0 {
			amountUSDCents = 300
		}
		if s.fx != nil {
			if q, err := s.fx.USDToIDR(ctx); err == nil && q.Rate > 0 {
				fxRate = q.Rate
				amountIDR = fx.ConvertUSDCentsToIDR(amountUSDCents, q.Rate, 500)
			}
		}
		if amountIDR <= 0 {
			amountIDR = amountUSDCents * 165
		}
	}
	orderID := "ILA-SBX-" + now.Format("20060102") + "-" + strings.ToUpper(hex.EncodeToString(raw[:]))
	txn, err := duitku.CreateDirectTransaction(ctx, payment.CreateInput{
		InvoiceNumber:  orderID,
		AmountIDR:      amountIDR,
		AmountUSDCents: amountUSDCents,
		PaymentMethod:  method,
		CustomerEmail:  email,
		CustomerName:   name,
		ProductDetails: "Uji Coba Sandbox ILA (" + method + ")",
	})
	if err != nil {
		return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("gagal membuat transaksi sandbox Duitku"), err)
	}
	if err := s.audit.Record(ctx, AuditEntry{
		ActorID: actor.ID, Action: audit.InvoiceCreate,
		TargetType: "sandbox_payment", TargetID: orderID,
		Reason:    "tes sandbox payment gateway dari panel admin",
		RequestID: actor.RequestID,
		After: map[string]any{
			"rail": payment.RailFiat, "order_id": orderID,
			"amount_usd_cents": amountUSDCents, "amount_idr": amountIDR,
			"payment_method": txn.PaymentMethod, "fee_idr": txn.FeeIDR,
		},
	}); err != nil {
		return nil, err
	}
	return &dto.CheckoutResult{
		InvoiceNumber:   orderID,
		Rail:            payment.RailFiat,
		PayableCurrency: "IDR",
		TotalUSDCents:   amountUSDCents,
		FXRate:          fxRate,
		TotalIDR:        amountIDR,
		FeeIDR:          txn.FeeIDR,
		PaymentMethod:   txn.PaymentMethod,
		Reference:       txn.Reference,
		PaymentURL:      txn.PaymentURL,
		VANumber:        txn.VANumber,
		QRString:        txn.QRString,
		ExpiresAt:       dto.NewTimePair(txn.ExpiresAt),
		Status:          model.InvoicePending,
	}, nil
}

// CheckSandboxStatus memeriksa status transaksi sandbox langsung ke Duitku atau OxaPay.
func (s *adminBillingService) CheckSandboxStatus(ctx context.Context, orderID, rail string) (*dto.AdminSandboxStatusResponse, error) {
	cleanID := strings.TrimSpace(orderID)
	if cleanID == "" {
		return nil, validation("nomor transaksi sandbox wajib diisi")
	}
	cleanRail := strings.ToLower(strings.TrimSpace(rail))
	if cleanRail == "" {
		if strings.HasPrefix(cleanID, "ILA-SBX-") {
			cleanRail = payment.RailFiat
		} else {
			cleanRail = payment.RailCrypto
		}
	}

	if cleanRail == payment.RailCrypto {
		oxa, ok := s.cryptoGateway().(*payment.OxaPay)
		if !ok || !oxa.IsSandbox() {
			return nil, errors.Join(apperror.ErrForbidden, errors.New("cek status sandbox crypto hanya tersedia di mode sandbox"))
		}
		info, err := oxa.TransactionDetail(ctx, cleanID)
		if err != nil {
			return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("gagal memeriksa status ke OxaPay Sandbox"), err)
		}
		return &dto.AdminSandboxStatusResponse{
			Rail:           payment.RailCrypto,
			OrderID:        info.OrderID,
			Reference:      info.TrackID,
			AmountUSDCents: info.AmountUSDCents,
			Status:         info.Status,
			RawStatus:      info.RawStatus,
			StatusMessage:  info.Currency,
		}, nil
	}

	if !strings.HasPrefix(cleanID, "ILA-SBX-") {
		return nil, validation("nomor transaksi sandbox tidak valid")
	}
	duitku, ok := s.fiatGateway().(*payment.Duitku)
	if !ok || !duitku.IsSandbox() {
		return nil, errors.Join(apperror.ErrForbidden, errors.New("cek status sandbox hanya tersedia di mode sandbox"))
	}
	st, err := duitku.CheckTransactionStatus(ctx, cleanID)
	if err != nil {
		return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("gagal memeriksa status ke Duitku Sandbox"), err)
	}
	amt, _ := parseAdminAmount(st.Amount)
	fee, _ := parseAdminAmount(st.Fee)
	return &dto.AdminSandboxStatusResponse{
		Rail:          payment.RailFiat,
		OrderID:       cleanID,
		Reference:     st.Reference,
		AmountIDR:     amt,
		FeeIDR:        fee,
		Status:        duitku.MapStatus(st.StatusCode),
		RawStatus:     st.StatusCode,
		StatusMessage: st.StatusMessage,
	}, nil
}

func parseAdminAmount(raw string) (int64, error) {
	clean := strings.TrimSpace(raw)
	if clean == "" {
		return 0, nil
	}
	if i, err := strconv.ParseInt(clean, 10, 64); err == nil {
		return i, nil
	}
	f, err := strconv.ParseFloat(clean, 64)
	if err != nil {
		return 0, err
	}
	return int64(f), nil
}
