package payment

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"testing"
	"time"

	"ila/backend/internal/config"
)

func TestDuitkuCreateDirectTransaction_QRISAndVA(t *testing.T) {
	var lastInquiry map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/webapi/api/merchant/paymentmethod/getpaymentmethod":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"paymentFee": []map[string]any{
					{"paymentMethod": "SP", "paymentName": "SHOPEEPAY QRIS", "totalFee": "2100"},
					{"paymentMethod": "BC", "paymentName": "BCA VA", "totalFee": "4000"},
					{"paymentMethod": "BR", "paymentName": "BRIVA", "totalFee": "3000"},
					{"paymentMethod": "BV", "paymentName": "BSI VA", "totalFee": "3000"},
					{"paymentMethod": "M2", "paymentName": "MANDIRI VA", "totalFee": "4000"},
					{"paymentMethod": "DA", "paymentName": "DANA", "totalFee": "5000"},
					{"paymentMethod": "SA", "paymentName": "SHOPEEPAY", "totalFee": "4500"},
				},
			})
		case "/webapi/api/merchant/v2/inquiry":
			_ = json.NewDecoder(r.Body).Decode(&lastInquiry)
			method, _ := lastInquiry["paymentMethod"].(string)
			resp := map[string]any{
				"merchantCode":  "DS12345",
				"reference":     "REF-" + method,
				"paymentUrl":    "https://sandbox.duitku.com/pay/" + method,
				"amount":        "299000",
				"statusCode":    "00",
				"statusMessage": "SUCCESS",
			}
			if method == "SP" {
				resp["qrString"] = "00020101021226660014ID.CO.QRIS.WWW"
			} else if method == "BC" {
				resp["vaNumber"] = "7007014001444348"
			}
			_ = json.NewEncoder(w).Encode(resp)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	gw := NewDuitku("sandbox", srv.URL, "DS12345", "secret-api-key", "https://example.com/api/v1/webhook/payment", "https://example.com/langganan")
	gw.Now = func() time.Time { return time.Date(2026, 12, 6, 10, 0, 0, 0, time.UTC) }

	// 1. Cek ListPaymentMethods: SP (QRIS ShopeePay) fee = 0 (ditanggung merchant), BC = 4000 (customer).
	methods, err := gw.ListPaymentMethods(context.Background(), 299000)
	if err != nil {
		t.Fatalf("ListPaymentMethods error: %v", err)
	}
	if len(methods) != 5 {
		t.Fatalf("jumlah metode = %d, ingin 5 (QRIS SP + 4 VA)", len(methods))
	}
	for _, m := range methods {
		if m.Code == "DA" || m.Code == "SA" {
			t.Fatalf("channel e-wallet %s seharusnya nonaktif", m.Code)
		}
		if m.Code == "SP" && (m.FeeIDR != 0 || m.FeeByCustomer) {
			t.Fatalf("QRIS SP harus gratis bagi customer, dapat fee=%d feeByCustomer=%v", m.FeeIDR, m.FeeByCustomer)
		}
		if m.Code == "BC" && (m.FeeIDR != 4000 || !m.FeeByCustomer) {
			t.Fatalf("BCA VA harus fee=4000 ditanggung customer, dapat fee=%d feeByCustomer=%v", m.FeeIDR, m.FeeByCustomer)
		}
	}

	// 2. CreateDirectTransaction QRIS (SP) -> mengembalikan qrString & signatureVersion "2".
	qrisTxn, err := gw.CreateDirectTransaction(context.Background(), CreateInput{
		InvoiceNumber: "ILA-2026-000001",
		AmountIDR:     299000,
		PaymentMethod: "SP",
		CustomerEmail: "user@example.com",
		CustomerName:  "Ryan",
	})
	if err != nil {
		t.Fatalf("CreateDirectTransaction SP error: %v", err)
	}
	if qrisTxn.QRString == "" || qrisTxn.PaymentMethod != "SP" || qrisTxn.FeeIDR != 0 {
		t.Fatalf("hasil QRIS tidak sesuai: %+v", qrisTxn)
	}
	if lastInquiry["signatureVersion"] != "2" {
		t.Fatalf("signatureVersion = %v, ingin 2", lastInquiry["signatureVersion"])
	}
	wantSig := gw.signHMAC("DS12345" + "ILA-2026-000001" + "299000" + "user@example.com" + "SP")
	if lastInquiry["signature"] != wantSig {
		t.Fatalf("signature = %v, ingin %s", lastInquiry["signature"], wantSig)
	}

	// 3. CreateDirectTransaction BCA VA (BC) -> mengembalikan vaNumber & fee 4000.
	vaTxn, err := gw.CreateDirectTransaction(context.Background(), CreateInput{
		InvoiceNumber: "ILA-2026-000002",
		AmountIDR:     299000,
		PaymentMethod: "BC",
		CustomerEmail: "user@example.com",
		CustomerName:  "Ryan",
	})
	if err != nil {
		t.Fatalf("CreateDirectTransaction BC error: %v", err)
	}
	if vaTxn.VANumber != "7007014001444348" || vaTxn.FeeIDR != 4000 {
		t.Fatalf("hasil VA tidak sesuai: %+v", vaTxn)
	}
	// Channel e-wallet nonaktif (DA/SA) wajib ditolak pada inquiry.
	if _, err := gw.CreateDirectTransaction(context.Background(), CreateInput{
		InvoiceNumber: "ILA-2026-000003",
		AmountIDR:     299000,
		PaymentMethod: "DA",
	}); err == nil {
		t.Fatal("channel e-wallet DA seharusnya ditolak saat nonaktif")
	}
}

func TestDuitkuVerifyAndParseWebhook(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/webapi/api/merchant/transactionStatus" {
			http.NotFound(w, r)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"merchantOrderId": "ILA-2026-000010",
			"reference":       "REF-999",
			"amount":          "299000",
			"statusCode":      "00",
			"statusMessage":   "SUCCESS",
		})
	}))
	defer srv.Close()

	gw := NewDuitku("sandbox", srv.URL, "DS12345", "secret-api-key", "", "")
	sigV2 := gw.signHMAC("DS12345" + "299000" + "ILA-2026-000010" + "REF-999" + "SP" + "00" + "PUB-1")

	form := url.Values{}
	form.Set("merchantCode", "DS12345")
	form.Set("amount", "299000")
	form.Set("merchantOrderId", "ILA-2026-000010")
	form.Set("paymentCode", "SP")
	form.Set("resultCode", "00")
	form.Set("reference", "REF-999")
	form.Set("publisherOrderId", "PUB-1")
	form.Set("signature", sigV2)

	if err := gw.VerifyWebhook(context.Background(), nil, []byte(form.Encode())); err != nil {
		t.Fatalf("VerifyWebhook sah malah gagal: %v", err)
	}

	ev, err := gw.ParseWebhook([]byte(form.Encode()))
	if err != nil {
		t.Fatalf("ParseWebhook gagal: %v", err)
	}
	if ev.InvoiceNumber != "ILA-2026-000010" || ev.AmountIDR != 299000 || ev.Status != StatusPaid || ev.TransactionID != "REF-999" {
		t.Fatalf("event tidak sesuai: %+v", ev)
	}

	// Signature palsu wajib ditolak.
	form.Set("signature", "deadbeef")
	if err := gw.VerifyWebhook(context.Background(), nil, []byte(form.Encode())); err == nil {
		t.Fatal("signature palsu seharusnya ditolak")
	}

	// Signature V1 (tanpa reference/paymentCode/resultCode) wajib ditolak (ketat V2 saja).
	sigV1 := gw.signHMAC("DS12345" + "299000" + "ILA-2026-000010")
	form.Set("signature", sigV1)
	if err := gw.VerifyWebhook(context.Background(), nil, []byte(form.Encode())); err == nil {
		t.Fatal("signature v1 seharusnya ditolak karena kita ketat memakai v2")
	}

	// Nominal berbeda antara callback dan server Duitku wajib ditolak.
	sigTampered := gw.signHMAC("DS12345" + "10000" + "ILA-2026-000010" + "REF-999" + "SP" + "00" + "PUB-1")
	tampered := url.Values{}
	tampered.Set("merchantCode", "DS12345")
	tampered.Set("amount", "10000")
	tampered.Set("merchantOrderId", "ILA-2026-000010")
	tampered.Set("paymentCode", "SP")
	tampered.Set("resultCode", "00")
	tampered.Set("reference", "REF-999")
	tampered.Set("publisherOrderId", "PUB-1")
	tampered.Set("signature", sigTampered)
	if err := gw.VerifyWebhook(context.Background(), nil, []byte(tampered.Encode())); err == nil {
		t.Fatal("nominal callback yang berbeda dari server duitku seharusnya ditolak")
	}

	// Referensi berbeda antara callback dan server Duitku wajib ditolak.
	sigBadRef := gw.signHMAC("DS12345" + "299000" + "ILA-2026-000010" + "REF-PALSU" + "SP" + "00" + "PUB-1")
	badRef := url.Values{}
	badRef.Set("merchantCode", "DS12345")
	badRef.Set("amount", "299000")
	badRef.Set("merchantOrderId", "ILA-2026-000010")
	badRef.Set("paymentCode", "SP")
	badRef.Set("resultCode", "00")
	badRef.Set("reference", "REF-PALSU")
	badRef.Set("publisherOrderId", "PUB-1")
	badRef.Set("signature", sigBadRef)
	if err := gw.VerifyWebhook(context.Background(), nil, []byte(badRef.Encode())); err == nil {
		t.Fatal("referensi callback yang berbeda dari server duitku seharusnya ditolak")
	}
}

func TestNewFromConfigDuitku(t *testing.T) {
	gw, err := NewFromConfig(&config.Config{
		PaymentProvider:    ProviderDuitku,
		PublicURL:          "https://rekavia.com",
		DuitkuEnv:          "sandbox",
		DuitkuMerchantCode: "DS12345",
		DuitkuAPIKey:       "test-key",
	})
	if err != nil {
		t.Fatalf("NewFromConfig duitku error: %v", err)
	}
	if gw.Name() != ProviderDuitku {
		t.Fatalf("gateway = %q, ingin duitku", gw.Name())
	}
}

// TestDuitkuLiveSandbox menembak server sandbox Duitku sungguhan untuk semua 7 channel.
// Hanya berjalan bila DUITKU_LIVE_SANDBOX=1 agar tidak memanggil jaringan di unit test rutin.
func TestDuitkuLiveSandbox(t *testing.T) {
	if os.Getenv("DUITKU_LIVE_SANDBOX") != "1" {
		t.Skip("set DUITKU_LIVE_SANDBOX=1 untuk tes live ke Duitku Sandbox")
	}
	merchant := os.Getenv("DUITKU_MERCHANT_CODE")
	apiKey := os.Getenv("DUITKU_API_KEY")
	if merchant == "" || apiKey == "" {
		t.Fatal("DUITKU_MERCHANT_CODE dan DUITKU_API_KEY wajib diisi")
	}
	gw := NewDuitku(
		"sandbox",
		"",
		merchant,
		apiKey,
		"https://rekavia.com/api/v1/webhook/payment",
		"https://rekavia.com/langganan",
	)
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()

	methods, err := gw.ListPaymentMethods(ctx, 299000)
	if err != nil {
		t.Fatalf("ListPaymentMethods gagal: %v", err)
	}
	t.Logf("=== GET PAYMENT METHODS (amount=299000) ===")
	for _, m := range methods {
		t.Logf("  [%s] %-28s cat=%-7s fee=%d feeByCustomer=%v img=%v", m.Code, m.Name, m.Category, m.FeeIDR, m.FeeByCustomer, m.ImageURL != "")
	}

	stamp := time.Now().Unix()
	channels := []string{"SP", "BC", "BR", "BV", "M2"}
	t.Logf("=== CREATE DIRECT TRANSACTION (v2/inquiry) + TRANSACTION STATUS ===")
	for _, code := range channels {
		orderID := fmt.Sprintf("ILA-SBX-%d-%s", stamp, code)
		txn, err := gw.CreateDirectTransaction(ctx, CreateInput{
			InvoiceNumber:  orderID,
			AmountIDR:      299000,
			PaymentMethod:  code,
			CustomerEmail:  "sandbox-test@rekavia.com",
			CustomerName:   "Tester ILA",
			ProductDetails: "Tes Sandbox ILA Basic",
		})
		if err != nil {
			t.Errorf("[%s] CreateDirectTransaction GAGAL: %v", code, err)
			continue
		}
		st, stErr := gw.CheckTransactionStatus(ctx, orderID)
		stInfo := "err"
		if stErr == nil && st != nil {
			stInfo = fmt.Sprintf("code=%s msg=%s amt=%s fee=%s", st.StatusCode, st.StatusMessage, st.Amount, st.Fee)
		} else if stErr != nil {
			stInfo = stErr.Error()
		}
		t.Logf("  [%s] OK ref=%s fee=%d va=%q qrLen=%d url=%v | status=(%s)",
			code, txn.Reference, txn.FeeIDR, txn.VANumber, len(txn.QRString), txn.PaymentURL != "", stInfo)
	}
}
