package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/fx"
	"ila/backend/internal/model"
	"ila/backend/internal/payment"
)

type stubDirectFiatGateway struct {
	lastInput payment.CreateInput
}

func (g *stubDirectFiatGateway) Name() string { return payment.ProviderDuitku }
func (g *stubDirectFiatGateway) CreateTransaction(_ context.Context, inv string, _ int64) (*payment.Transaction, error) {
	return &payment.Transaction{Reference: "REF-" + inv, ExpiresAt: time.Now().Add(time.Hour)}, nil
}
func (g *stubDirectFiatGateway) CreateDirectTransaction(_ context.Context, in payment.CreateInput) (*payment.Transaction, error) {
	g.lastInput = in
	return &payment.Transaction{
		Reference:     "DUITKU-" + in.InvoiceNumber,
		PaymentMethod: in.PaymentMethod,
		QRString:      "00020101021226680016ID.TEST",
		ExpiresAt:     time.Now().Add(time.Hour),
		Currency:      "IDR",
	}, nil
}
func (g *stubDirectFiatGateway) VerifyWebhook(_ context.Context, _ map[string]string, _ []byte) error {
	return nil
}
func (g *stubDirectFiatGateway) ParseWebhook(_ []byte) (*payment.WebhookEvent, error) {
	return &payment.WebhookEvent{}, nil
}
func (g *stubDirectFiatGateway) MapStatus(raw string) string { return raw }
func (g *stubDirectFiatGateway) RequestRefund(_ context.Context, _ string, _ int64, _ string) error {
	return nil
}

func signOxaPayTest(secret string, body []byte) string {
	mac := hmac.New(sha512.New, []byte(secret))
	mac.Write(body)
	return hex.EncodeToString(mac.Sum(nil))
}

func TestHybridCheckoutFiatFXAndCryptoOxaPay(t *testing.T) {
	const merchantKey = "OXA-TEST-SECRET"
	var detailStatus string
	var detailOrderID string

	oxaSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Method == http.MethodPost && r.URL.Path == "/payment/invoice" {
			var req map[string]any
			_ = json.NewDecoder(r.Body).Decode(&req)
			detailOrderID, _ = req["order_id"].(string)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status": 200,
				"data": map[string]any{
					"track_id":    "99887766",
					"payment_url": "https://pay.oxapay.com/99887766",
					"expired_at":  time.Now().Add(time.Hour).Unix(),
				},
			})
			return
		}
		if r.Method == http.MethodGet && r.URL.Path == "/payment/99887766" {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status": 200,
				"data": map[string]any{
					"track_id": "99887766",
					"order_id": detailOrderID,
					"amount":   3.0,
					"currency": "USD",
					"status":   detailStatus,
					"sandbox":  true,
				},
			})
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer oxaSrv.Close()

	fiatGw := &stubDirectFiatGateway{}
	cryptoGw := payment.NewOxaPay(oxaSrv.URL, merchantKey, "https://example.com/api/v1/webhook/payment/crypto", "https://example.com/langganan", "BEP20", true, 1, 1)
	reg := &payment.Registry{Fiat: fiatGw, Crypto: cryptoGw}

	store := newFakeBillingStore()
	pricingStore := newFakePricingStore()
	pricingSvc := NewPricingService(pricingStore)
	fxProvider := fx.StaticProvider{Rate: 18400, Source: "test"}
	SetPricingFX(pricingSvc, fxProvider)

	svc := NewBillingService(verifiedUsers{}, store, pricingSvc, fakeCouponLookup{}, fiatGw, &fakeAdminAudit{}, nil)
	SetBillingRegistry(svc, reg)
	SetBillingFX(svc, fxProvider)

	// 1. Checkout Fiat: $3.00 * 18400 = 55200 -> dibulatkan ke Rp 55.000
	fiatRes, err := svc.Checkout(context.Background(), "u-fiat", dto.CheckoutRequest{
		PlanCode:      model.TierBasic,
		PaymentMethod: "SP",
	})
	if err != nil {
		t.Fatalf("checkout fiat gagal: %v", err)
	}
	if fiatRes.Rail != payment.RailFiat || fiatRes.PayableCurrency != "IDR" {
		t.Fatalf("rail/currency fiat tidak sesuai: %+v", fiatRes)
	}
	if fiatRes.TotalUSDCents != 300 || fiatRes.TotalIDR != 55000 || fiatRes.FXRate != 18400 {
		t.Fatalf("konversi fiat FX tidak sesuai: %+v", fiatRes)
	}
	if fiatGw.lastInput.AmountIDR != 55000 {
		t.Fatalf("Duitku seharusnya menerima 55000, dapat %d", fiatGw.lastInput.AmountIDR)
	}

	// 2. Checkout Crypto: $3.00 -> OxaPay Hosted Invoice
	cryptoRes, err := svc.Checkout(context.Background(), "u-crypto", dto.CheckoutRequest{
		PlanCode:      model.TierBasic,
		PaymentMethod: "USDT_BEP20",
	})
	if err != nil {
		t.Fatalf("checkout crypto gagal: %v", err)
	}
	if cryptoRes.Rail != payment.RailCrypto || cryptoRes.PayableCurrency != "USD" {
		t.Fatalf("rail/currency crypto tidak sesuai: %+v", cryptoRes)
	}
	if cryptoRes.TotalUSDCents != 300 || cryptoRes.TotalIDR != 0 {
		t.Fatalf("nominal crypto tidak sesuai: %+v", cryptoRes)
	}
	if cryptoRes.PaymentURL != "https://pay.oxapay.com/99887766" {
		t.Fatalf("payment_url crypto tidak sesuai: %s", cryptoRes.PaymentURL)
	}

	// 3. Webhook OxaPay status "Paying" TIDAK boleh mengaktifkan tier.
	detailStatus = "Paying"
	payingBody, _ := json.Marshal(map[string]any{
		"track_id": "99887766",
		"order_id": cryptoRes.InvoiceNumber,
		"amount":   3.0,
		"currency": "USD",
		"status":   "Paying",
	})
	if err := svc.HandleWebhookForRail(context.Background(), payment.RailCrypto, map[string]string{
		"HMAC": signOxaPayTest(merchantKey, payingBody),
	}, payingBody); err != nil {
		t.Fatalf("webhook paying harus sukses tanpa aktivasi: %v", err)
	}
	if len(store.tierChanges) != 0 {
		t.Fatalf("status Paying tidak boleh menaikkan tier, dapat %+v", store.tierChanges)
	}

	// 4. Webhook OxaPay status "Paid" pada track_id yang SAMA harus tetap diproses
	// dan mengaktifkan tier (tidak terblokir oleh webhook "Paying" sebelumnya).
	detailStatus = "Paid"
	paidBody, _ := json.Marshal(map[string]any{
		"track_id": "99887766",
		"order_id": cryptoRes.InvoiceNumber,
		"amount":   3.0,
		"currency": "USD",
		"status":   "Paid",
	})
	if err := svc.HandleWebhookForRail(context.Background(), payment.RailCrypto, map[string]string{
		"HMAC": signOxaPayTest(merchantKey, paidBody),
	}, paidBody); err != nil {
		t.Fatalf("webhook paid gagal: %v", err)
	}
	if len(store.tierChanges) != 1 || store.tierChanges[0].userID != "u-crypto" || store.tierChanges[0].plan != model.TierBasic {
		t.Fatalf("tier crypto harus aktif setelah webhook Paid, dapat %+v", store.tierChanges)
	}
	if store.invoices[cryptoRes.InvoiceNumber].Status != model.InvoicePaid {
		t.Fatalf("invoice crypto seharusnya paid, dapat %s", store.invoices[cryptoRes.InvoiceNumber].Status)
	}
}

func TestCryptoWebhookSecurityGuards(t *testing.T) {
	const merchantKey = "OXA-SEC-SECRET"
	statuses := map[string]string{
		"111": "Paid",
		"222": "Expired",
		"333": "Paid",
		"444": "Paid",
	}
	orders := map[string]string{
		"111": "ILA-SBX-20260101-120000",
		"222": "ILA-INV-EXP",
		"333": "ILA-INV-REFUNDED",
		"444": "ILA-INV-BIND",
	}

	oxaSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		id := r.URL.Path[len("/payment/"):]
		st, ok := statuses[id]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status": 200,
			"data": map[string]any{
				"track_id": id,
				"order_id": orders[id],
				"amount":   5.0,
				"currency": "USD",
				"status":   st,
				"sandbox":  true,
			},
		})
	}))
	defer oxaSrv.Close()

	fiatGw := &stubDirectFiatGateway{}
	cryptoGw := payment.NewOxaPay(oxaSrv.URL, merchantKey, "", "", "BSC", true, 1, 1)
	reg := &payment.Registry{Fiat: fiatGw, Crypto: cryptoGw}

	store := newFakeBillingStore()
	now := time.Now().UTC()
	store.invoices["ILA-INV-EXP"] = &model.Invoice{
		ID: "inv-exp", Number: "ILA-INV-EXP", UserID: "u-exp", PlanCode: model.TierBasic,
		Rail: payment.RailCrypto, PayableCurrency: "USD", TotalUSDCents: 500,
		Status: model.InvoicePending, Gateway: payment.ProviderOxaPay, GatewayRef: "222",
		PeriodStart: now, PeriodEnd: now.AddDate(0, 1, 0),
	}
	store.invoices["ILA-INV-REFUNDED"] = &model.Invoice{
		ID: "inv-ref", Number: "ILA-INV-REFUNDED", UserID: "u-ref", PlanCode: model.TierBasic,
		Rail: payment.RailCrypto, PayableCurrency: "USD", TotalUSDCents: 500,
		Status: model.InvoiceRefunded, Gateway: payment.ProviderOxaPay, GatewayRef: "333",
		PeriodStart: now, PeriodEnd: now.AddDate(0, 1, 0),
	}
	store.invoices["ILA-INV-BIND"] = &model.Invoice{
		ID: "inv-bind", Number: "ILA-INV-BIND", UserID: "u-bind", PlanCode: model.TierBasic,
		Rail: payment.RailCrypto, PayableCurrency: "USD", TotalUSDCents: 500,
		Status: model.InvoicePending, Gateway: payment.ProviderOxaPay, GatewayRef: "999-ASLI",
		PeriodStart: now, PeriodEnd: now.AddDate(0, 1, 0),
	}

	pricingSvc := NewPricingService(newFakePricingStore())
	svc := NewBillingService(verifiedUsers{}, store, pricingSvc, fakeCouponLookup{}, fiatGw, &fakeAdminAudit{}, nil)
	SetBillingRegistry(svc, reg)

	send := func(trackID, orderID, status string) error {
		body, _ := json.Marshal(map[string]any{
			"track_id": trackID, "order_id": orderID, "type": "invoice",
			"amount": 5.0, "currency": "USD", "status": status,
		})
		return svc.HandleWebhookForRail(context.Background(), payment.RailCrypto, map[string]string{
			"HMAC": signOxaPayTest(merchantKey, body),
		}, body)
	}

	// 1. Webhook sandbox admin (ILA-SBX-*) selesai sukses tanpa 404.
	if err := send("111", "ILA-SBX-20260101-120000", "Paid"); err != nil {
		t.Fatalf("webhook ILA-SBX-* seharusnya sukses: %v", err)
	}

	// 2. track_id tidak cocok dengan GatewayRef invoice wajib ditolak.
	if err := send("444", "ILA-INV-BIND", "Paid"); err == nil {
		t.Fatal("track_id berbeda dari GatewayRef seharusnya ditolak")
	}

	// 3. Invoice expired lalu disusul manual_accept (Paid) pada track_id yang sama tetap bisa aktif.
	if err := send("222", "ILA-INV-EXP", "Expired"); err != nil {
		t.Fatalf("webhook Expired gagal: %v", err)
	}
	if store.invoices["ILA-INV-EXP"].Status != model.InvoiceExpired {
		t.Fatalf("invoice seharusnya expired, dapat %s", store.invoices["ILA-INV-EXP"].Status)
	}
	statuses["222"] = "manual_accept"
	if err := send("222", "ILA-INV-EXP", "manual_accept"); err != nil {
		t.Fatalf("webhook manual_accept setelah Expired gagal: %v", err)
	}
	if store.invoices["ILA-INV-EXP"].Status != model.InvoicePaid {
		t.Fatalf("invoice seharusnya lunas setelah manual_accept, dapat %s", store.invoices["ILA-INV-EXP"].Status)
	}

	// 4. Invoice refunded tidak boleh direaktivasi oleh webhook Paid.
	if err := send("333", "ILA-INV-REFUNDED", "Paid"); err != nil {
		t.Fatalf("webhook pada invoice refunded seharusnya diabaikan aman: %v", err)
	}
	if store.invoices["ILA-INV-REFUNDED"].Status != model.InvoiceRefunded {
		t.Fatalf("invoice refunded tidak boleh berubah status, dapat %s", store.invoices["ILA-INV-REFUNDED"].Status)
	}
}

func TestBlockSandboxCheckoutInProduction(t *testing.T) {
	fiatSandbox := payment.NewDuitku("sandbox", "http://127.0.0.1:1", "DS123", "key", "", "")
	cryptoLive := payment.NewOxaPay("http://127.0.0.1:1", "OXA-LIVE-KEY", "", "", "BSC", false, 1, 1)
	cryptoSandbox := payment.NewOxaPay("http://127.0.0.1:1", "OXA-SBX-KEY", "", "", "BSC", true, 1, 1)

	store := newFakeBillingStore()
	pricingSvc := NewPricingService(newFakePricingStore())

	// Kasus 1: Fiat sandbox + Crypto live -> PaymentMethods hanya tampilkan Crypto live, checkout Fiat ditolak.
	svc := NewBillingService(verifiedUsers{}, store, pricingSvc, fakeCouponLookup{}, fiatSandbox, &fakeAdminAudit{}, nil)
	SetBillingRegistry(svc, &payment.Registry{Fiat: fiatSandbox, Crypto: cryptoLive})
	SetBillingBlockSandboxCheckout(svc, true)

	methods, err := svc.PaymentMethods(context.Background(), 300)
	if err != nil {
		t.Fatalf("PaymentMethods gagal: %v", err)
	}
	if len(methods) != 1 || methods[0].Code != payment.MethodCryptoUSDTBEP20 {
		t.Fatalf("seharusnya hanya 1 metode crypto live, dapat %+v", methods)
	}
	if _, err := svc.Checkout(context.Background(), "u-prod", dto.CheckoutRequest{
		PlanCode:      model.TierBasic,
		PaymentMethod: "SP",
	}); err == nil {
		t.Fatal("checkout fiat sandbox di produksi seharusnya ditolak")
	}

	// Kasus 2: Crypto sandbox di produksi -> checkout Crypto juga ditolak & PaymentMethods kosong.
	svc2 := NewBillingService(verifiedUsers{}, store, pricingSvc, fakeCouponLookup{}, payment.NewManual(), &fakeAdminAudit{}, nil)
	SetBillingRegistry(svc2, &payment.Registry{Fiat: payment.NewManual(), Crypto: cryptoSandbox})
	SetBillingBlockSandboxCheckout(svc2, true)

	methods2, err := svc2.PaymentMethods(context.Background(), 300)
	if err != nil {
		t.Fatalf("PaymentMethods2 gagal: %v", err)
	}
	if len(methods2) != 0 {
		t.Fatalf("seharusnya tidak ada metode aktif saat fiat off & crypto sandbox, dapat %+v", methods2)
	}
	if _, err := svc2.Checkout(context.Background(), "u-prod", dto.CheckoutRequest{
		PlanCode:      model.TierBasic,
		PaymentMethod: payment.MethodCryptoUSDTBEP20,
	}); err == nil {
		t.Fatal("checkout crypto sandbox di produksi seharusnya ditolak")
	}
}
