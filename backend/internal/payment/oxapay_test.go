package payment_test

import (
	"context"
	"crypto/hmac"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"ila/backend/internal/payment"
)

func signOxaPay(key string, body []byte) string {
	mac := hmac.New(sha512.New, []byte(key))
	mac.Write(body)
	return hex.EncodeToString(mac.Sum(nil))
}

func TestOxaPayCreateInvoiceAndDetail(t *testing.T) {
	const apiKey = "TEST-KEY-123"
	var gotKey string
	var gotPayload map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotKey = r.Header.Get("merchant_api_key")
		switch r.URL.Path {
		case "/payment/invoice":
			_ = json.NewDecoder(r.Body).Decode(&gotPayload)
			_, _ = w.Write([]byte(`{"data":{"track_id":"120633307","payment_url":"https://pay.oxapay.com/16925293/120633307","expired_at":1796929169},"status":200,"message":"ok"}`))
		case "/payment/120633307":
			_, _ = w.Write([]byte(`{"data":{"track_id":"120633307","order_id":"ILA-2026-0001","amount":3,"currency":"USD","status":"paid","sandbox":true},"status":200,"message":"ok"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	gw := payment.NewOxaPay(srv.URL, apiKey, "https://app.example/api/v1/webhook/payment/crypto", "https://app.example/langganan", "BSC", true, 1, 1.0)
	gw.HTTP = srv.Client()

	tx, err := gw.CreateDirectTransaction(context.Background(), payment.CreateInput{
		InvoiceNumber:  "ILA-2026-0001",
		AmountUSDCents: 300,
		CustomerEmail:  "trader@example.com",
		ProductDetails: "Langganan ILA Platform (BASIC)",
	})
	if err != nil {
		t.Fatalf("CreateDirectTransaction gagal: %v", err)
	}
	if gotKey != apiKey {
		t.Fatalf("merchant_api_key = %q, ingin %q", gotKey, apiKey)
	}
	if gotPayload["amount"] != float64(3) || gotPayload["currency"] != "USD" || gotPayload["sandbox"] != true {
		t.Fatalf("payload tidak sesuai: %+v", gotPayload)
	}
	if gotPayload["fee_paid_by_payer"] != float64(1) {
		t.Fatalf("fee_paid_by_payer seharusnya 1, dapat %v", gotPayload["fee_paid_by_payer"])
	}
	if tx.Reference != "120633307" || tx.PaymentURL == "" || tx.Currency != "USD" {
		t.Fatalf("hasil transaksi tidak lengkap: %+v", tx)
	}

	detail, err := gw.TransactionDetail(context.Background(), "120633307")
	if err != nil {
		t.Fatalf("TransactionDetail gagal: %v", err)
	}
	if detail.Status != payment.StatusPaid || detail.AmountUSDCents != 300 || detail.OrderID != "ILA-2026-0001" {
		t.Fatalf("detail tidak cocok: %+v", detail)
	}
}

func TestOxaPayWebhookHMACAndStatusMapping(t *testing.T) {
	const apiKey = "SECRET-KEY-999"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/payment/151811887" {
			_, _ = w.Write([]byte(`{"data":{"track_id":"151811887","order_id":"ILA-2026-0002","amount":5,"currency":"USD","status":"paid","sandbox":true},"status":200}`))
			return
		}
		if r.URL.Path == "/payment/151811888" {
			_, _ = w.Write([]byte(`{"data":{"track_id":"151811888","order_id":"ILA-2026-0003","amount":5,"currency":"USD","status":"paying","sandbox":true},"status":200}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	gw := payment.NewOxaPay(srv.URL, apiKey, "", "", "BSC", true, 1, 1.0)
	gw.HTTP = srv.Client()

	// 1. Paid webhook dengan koin non-USD: value adalah nilai USD.
	paidBody := []byte(`{"track_id":"151811887","status":"Paid","type":"invoice","amount":12.5,"value":5.0,"currency":"POL","order_id":"ILA-2026-0002","date":1738493900}`)
	hdr := map[string]string{"HMAC": signOxaPay(apiKey, paidBody)}
	if err := gw.VerifyWebhook(context.Background(), hdr, paidBody); err != nil {
		t.Fatalf("VerifyWebhook sah seharusnya lulus: %v", err)
	}
	ev, err := gw.ParseWebhook(paidBody)
	if err != nil {
		t.Fatalf("ParseWebhook gagal: %v", err)
	}
	if ev.Status != payment.StatusPaid || ev.AmountUSDCents != 500 || ev.InvoiceNumber != "ILA-2026-0002" {
		t.Fatalf("event paid tidak cocok: %+v", ev)
	}

	// 2. HMAC palsu wajib ditolak.
	if err := gw.VerifyWebhook(context.Background(), map[string]string{"HMAC": "deadbeef"}, paidBody); err == nil {
		t.Fatal("HMAC palsu seharusnya ditolak")
	}

	// 3. Status Paying wajib tetap StatusPending (tidak mengaktifkan paket).
	payingBody := []byte(`{"track_id":"151811888","status":"Paying","type":"invoice","amount":5,"value":5,"currency":"USDT","order_id":"ILA-2026-0003"}`)
	if err := gw.VerifyWebhook(context.Background(), map[string]string{"hmac": signOxaPay(apiKey, payingBody)}, payingBody); err != nil {
		t.Fatalf("VerifyWebhook paying sah seharusnya lulus: %v", err)
	}
	evPaying, err := gw.ParseWebhook(payingBody)
	if err != nil {
		t.Fatalf("ParseWebhook paying gagal: %v", err)
	}
	if evPaying.Status != payment.StatusPending {
		t.Fatalf("status Paying seharusnya StatusPending, dapat %q", evPaying.Status)
	}
}

func TestOxaPaySecurityGuards(t *testing.T) {
	const apiKey = "SEC-KEY-777"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/payment/50001":
			// Sandbox=true dari OxaPay sementara server kita mode live (Sandbox=false)
			_, _ = w.Write([]byte(`{"data":{"track_id":"50001","order_id":"ILA-LIVE-1","amount":5,"currency":"USD","status":"paid","sandbox":true},"status":200}`))
		case "/payment/50002":
			// Gateway hanya mencatat $1, tapi webhook mencoba mengklaim $9
			_, _ = w.Write([]byte(`{"data":{"track_id":"50002","order_id":"ILA-LIVE-2","amount":1,"currency":"USD","status":"paid","sandbox":false},"status":200}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	liveGw := payment.NewOxaPay(srv.URL, apiKey, "", "", "BSC", false, 1, 1.0)
	liveGw.HTTP = srv.Client()

	// 1. Webhook sandbox wajib ditolak pada server live.
	sbxBody := []byte(`{"track_id":"50001","status":"Paid","type":"invoice","amount":5,"currency":"USD","order_id":"ILA-LIVE-1"}`)
	if err := liveGw.VerifyWebhook(context.Background(), map[string]string{"HMAC": signOxaPay(apiKey, sbxBody)}, sbxBody); err == nil {
		t.Fatal("webhook sandbox seharusnya ditolak saat server berjalan di mode live")
	}

	// 2. Webhook non-invoice (mis. payout) wajib ditolak.
	payoutBody := []byte(`{"track_id":"50001","status":"Paid","type":"payout","amount":5,"currency":"USD","order_id":"ILA-LIVE-1"}`)
	if _, err := liveGw.ParseWebhook(payoutBody); err == nil {
		t.Fatal("webhook bertipe payout seharusnya ditolak")
	}

	// 3. Path traversal pada track_id wajib ditolak.
	if _, err := liveGw.TransactionDetail(context.Background(), "../payout/123"); err == nil {
		t.Fatal("track_id dengan path traversal seharusnya ditolak")
	}

	// 4. Inflasi nominal pada webhook ($9 padahal gateway hanya $1) wajib ditolak.
	inflatedBody := []byte(`{"track_id":"50002","status":"Paid","type":"invoice","amount":9,"value":9,"currency":"USD","order_id":"ILA-LIVE-2"}`)
	if err := liveGw.VerifyWebhook(context.Background(), map[string]string{"HMAC": signOxaPay(apiKey, inflatedBody)}, inflatedBody); err == nil {
		t.Fatal("webhook dengan inflasi nominal seharusnya ditolak")
	}
}
