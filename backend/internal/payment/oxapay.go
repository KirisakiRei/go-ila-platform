package payment

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	oxaPayDefaultBaseURL  = "https://api.oxapay.com/v1"
	MethodCryptoUSDTBEP20 = "CRYPTO_USDT_BEP20"
)

// OxaPay adalah adapter gateway pembayaran kripto (Hosted Invoice API v1)
// yang mendukung sandbox maupun live dengan verifikasi HMAC-SHA512.
type OxaPay struct {
	BaseURL           string
	MerchantAPIKey    string
	CallbackURL       string
	ReturnURL         string
	Network           string
	Sandbox           bool
	FeePaidByPayer    int
	UnderPaidCoverage float64
	LifetimeMinutes   int
	HTTP              *http.Client
	Now               func() time.Time
}

// OxaPayDetail adalah status tagihan yang dikonfirmasi langsung dari GET /payment/{track_id}.
type OxaPayDetail struct {
	TrackID        string
	OrderID        string
	AmountUSDCents int64
	Currency       string
	RawStatus      string
	Status         string
	Sandbox        bool
}

// NewOxaPay menyusun adapter OxaPay v1.
func NewOxaPay(baseURL, merchantAPIKey, callbackURL, returnURL, network string, sandbox bool, feePaidByPayer int, underPaidCoverage float64) *OxaPay {
	resolvedBase := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if resolvedBase == "" {
		resolvedBase = oxaPayDefaultBaseURL
	}
	resolvedNet := strings.ToUpper(strings.TrimSpace(network))
	if resolvedNet == "" {
		resolvedNet = "BSC"
	}
	if feePaidByPayer < 0 {
		feePaidByPayer = 0
	}
	if feePaidByPayer > 1 {
		feePaidByPayer = 1
	}
	if underPaidCoverage < 0 {
		underPaidCoverage = 0
	}
	return &OxaPay{
		BaseURL:           resolvedBase,
		MerchantAPIKey:    strings.TrimSpace(merchantAPIKey),
		CallbackURL:       strings.TrimSpace(callbackURL),
		ReturnURL:         strings.TrimSpace(returnURL),
		Network:           resolvedNet,
		Sandbox:           sandbox,
		FeePaidByPayer:    feePaidByPayer,
		UnderPaidCoverage: underPaidCoverage,
		LifetimeMinutes:   60,
		HTTP:              &http.Client{Timeout: 15 * time.Second},
		Now:               func() time.Time { return time.Now().UTC() },
	}
}

func (o *OxaPay) Name() string {
	return ProviderOxaPay
}

func (o *OxaPay) Ready() bool {
	return o.MerchantAPIKey != ""
}

func (o *OxaPay) IsSandbox() bool {
	return o.Sandbox
}

func (o *OxaPay) httpClient() *http.Client {
	if o.HTTP != nil {
		return o.HTTP
	}
	return &http.Client{Timeout: 15 * time.Second}
}

func (o *OxaPay) now() time.Time {
	if o.Now != nil {
		return o.Now()
	}
	return time.Now().UTC()
}

// ListPaymentMethods mengembalikan metode bayar kripto (USDT BEP20).
func (o *OxaPay) ListPaymentMethods(_ context.Context, _ int64) ([]PaymentMethodOption, error) {
	if !o.Ready() {
		return nil, nil
	}
	return []PaymentMethodOption{
		{
			Code:          MethodCryptoUSDTBEP20,
			Name:          "USDT (BEP20)",
			Category:      "crypto",
			Rail:          RailCrypto,
			Currency:      "USD",
			Description:   "Bayar dengan USDT jaringan BEP20 (BNB Smart Chain) · Biaya jaringan & gateway ditanggung pembeli",
			FeeIDR:        0,
			FeeByCustomer: true,
		},
	}, nil
}

// CreateTransaction membuat Hosted Invoice OxaPay dari nilai USD cents.
// Catatan: argumen kedua mengikuti signature Gateway, namun untuk rail crypto
// gunakan CreateDirectTransaction dengan AmountUSDCents.
func (o *OxaPay) CreateTransaction(ctx context.Context, invoiceNumber string, amountUSDCents int64) (*Transaction, error) {
	return o.CreateDirectTransaction(ctx, CreateInput{
		InvoiceNumber:  invoiceNumber,
		AmountUSDCents: amountUSDCents,
		PaymentMethod:  MethodCryptoUSDTBEP20,
	})
}

// CreateDirectTransaction memanggil POST /v1/payment/invoice (Hosted Invoice).
func (o *OxaPay) CreateDirectTransaction(ctx context.Context, input CreateInput) (*Transaction, error) {
	if !o.Ready() {
		return nil, ErrDisabled
	}
	if input.AmountUSDCents <= 0 {
		return nil, errors.New("nominal USD tagihan kripto harus lebih dari nol")
	}

	lifetime := input.ExpiryMinutes
	if lifetime < 15 || lifetime > 2880 {
		lifetime = o.LifetimeMinutes
		if lifetime < 15 || lifetime > 2880 {
			lifetime = 60
		}
	}

	usdAmount := math.Round(float64(input.AmountUSDCents)) / 100.0
	desc := strings.TrimSpace(input.ProductDetails)
	if desc == "" {
		desc = "Langganan ILA Platform"
	}

	payload := map[string]any{
		"amount":              usdAmount,
		"currency":            "USD",
		"to_currency":         "USDT",
		"lifetime":            lifetime,
		"fee_paid_by_payer":   o.FeePaidByPayer,
		"under_paid_coverage": o.UnderPaidCoverage,
		"order_id":            input.InvoiceNumber,
		"description":         desc,
		"sandbox":             o.Sandbox,
	}
	if o.CallbackURL != "" {
		payload["callback_url"] = o.CallbackURL
	}
	if o.ReturnURL != "" {
		payload["return_url"] = o.ReturnURL
	}
	if email := strings.TrimSpace(input.CustomerEmail); email != "" {
		payload["email"] = email
	}

	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("menyusun permintaan oxapay: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, o.BaseURL+"/payment/invoice", bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("membuat request oxapay: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("merchant_api_key", o.MerchantAPIKey)

	resp, err := o.httpClient().Do(req)
	if err != nil {
		return nil, fmt.Errorf("menghubungi oxapay: %w", err)
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("oxapay menolak tagihan (status %d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var parsed struct {
		Status  int    `json:"status"`
		Message string `json:"message"`
		Data    struct {
			TrackID    string `json:"track_id"`
			PaymentURL string `json:"payment_url"`
			ExpiredAt  int64  `json:"expired_at"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, fmt.Errorf("membaca balasan oxapay: %w", err)
	}
	if parsed.Status != 0 && parsed.Status != 200 {
		return nil, fmt.Errorf("oxapay gagal (%d): %s", parsed.Status, parsed.Message)
	}
	if strings.TrimSpace(parsed.Data.PaymentURL) == "" || strings.TrimSpace(parsed.Data.TrackID) == "" {
		return nil, errors.New("oxapay tidak mengembalikan track_id atau payment_url")
	}

	expiresAt := o.now().Add(time.Duration(lifetime) * time.Minute)
	if parsed.Data.ExpiredAt > 0 {
		expiresAt = time.Unix(parsed.Data.ExpiredAt, 0).UTC()
	}

	method := strings.ToUpper(strings.TrimSpace(input.PaymentMethod))
	if method == "" {
		method = MethodCryptoUSDTBEP20
	}

	return &Transaction{
		Reference:     parsed.Data.TrackID,
		PaymentURL:    parsed.Data.PaymentURL,
		PaymentMethod: method,
		Currency:      "USD",
		ExpiresAt:     expiresAt,
	}, nil
}

// VerifyWebhook memeriksa tanda tangan HMAC-SHA512 atas raw body lalu
// memverifikasi ulang status dan order_id langsung ke GET /v1/payment/{track_id}.
func (o *OxaPay) VerifyWebhook(ctx context.Context, header map[string]string, body []byte) error {
	if !o.Ready() {
		return ErrDisabled
	}

	gotHMAC := ""
	for k, v := range header {
		if strings.EqualFold(strings.TrimSpace(k), "hmac") {
			gotHMAC = strings.ToLower(strings.TrimSpace(v))
			break
		}
	}
	if gotHMAC == "" {
		return errors.New("header HMAC webhook kripto kosong")
	}

	mac := hmac.New(sha512.New, []byte(o.MerchantAPIKey))
	mac.Write(body)
	expected := hex.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(expected), []byte(gotHMAC)) {
		return errors.New("tanda tangan HMAC webhook kripto tidak sah")
	}

	event, err := o.ParseWebhook(body)
	if err != nil {
		return err
	}
	if event.TransactionID == "" {
		return errors.New("webhook kripto tanpa track_id")
	}

	detail, err := o.TransactionDetail(ctx, event.TransactionID)
	if err != nil {
		return fmt.Errorf("memverifikasi pembayaran kripto ke gateway: %w", err)
	}
	if detail.Sandbox != o.Sandbox {
		return errors.New("mode sandbox/live webhook kripto tidak cocok dengan konfigurasi server")
	}
	if detail.OrderID != "" && event.InvoiceNumber != "" && detail.OrderID != event.InvoiceNumber {
		return errors.New("order_id webhook kripto tidak cocok dengan gateway")
	}
	if detail.Status != event.Status {
		return errors.New("status webhook kripto tidak cocok dengan gateway")
	}
	if detail.Currency != "" && !isUSDLike(detail.Currency) {
		return errors.New("mata uang transaksi kripto di gateway bukan USD")
	}
	if event.Status == StatusPaid {
		if detail.AmountUSDCents <= 0 || event.AmountUSDCents <= 0 {
			return errors.New("nominal transaksi kripto tidak sah")
		}
		// Cegah inflasi nominal pada payload webhook di luar batas wajar selisih kurs/overpay (5%).
		if detail.AmountUSDCents*105 < event.AmountUSDCents*100 {
			return errors.New("nominal webhook kripto melebihi nominal gateway")
		}
	}
	return nil
}

// TransactionDetail membaca status transaksi langsung dari GET /v1/payment/{track_id}.
func (o *OxaPay) TransactionDetail(ctx context.Context, trackID string) (*OxaPayDetail, error) {
	if !o.Ready() {
		return nil, ErrDisabled
	}
	trackID = strings.TrimSpace(trackID)
	if trackID == "" {
		return nil, errors.New("track_id wajib diisi")
	}
	if strings.ContainsAny(trackID, "/\\?#") || strings.Contains(trackID, "..") {
		return nil, errors.New("format track_id tidak sah")
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, o.BaseURL+"/payment/"+url.PathEscape(trackID), nil)
	if err != nil {
		return nil, fmt.Errorf("menyusun pemeriksaan oxapay: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("merchant_api_key", o.MerchantAPIKey)

	resp, err := o.httpClient().Do(req)
	if err != nil {
		return nil, fmt.Errorf("menghubungi oxapay: %w", err)
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("oxapay menolak pemeriksaan (status %d)", resp.StatusCode)
	}

	var parsed struct {
		Status  int    `json:"status"`
		Message string `json:"message"`
		Data    struct {
			TrackID  json.RawMessage `json:"track_id"`
			OrderID  string          `json:"order_id"`
			Amount   float64         `json:"amount"`
			Currency string          `json:"currency"`
			Status   string          `json:"status"`
			Sandbox  bool            `json:"sandbox"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, fmt.Errorf("membaca pemeriksaan oxapay: %w", err)
	}
	if parsed.Status != 0 && parsed.Status != 200 {
		return nil, fmt.Errorf("oxapay status check gagal (%d): %s", parsed.Status, parsed.Message)
	}

	resolvedTrack := rawJSONString(parsed.Data.TrackID)
	if resolvedTrack == "" {
		resolvedTrack = trackID
	}

	return &OxaPayDetail{
		TrackID:        resolvedTrack,
		OrderID:        strings.TrimSpace(parsed.Data.OrderID),
		AmountUSDCents: int64(math.Round(parsed.Data.Amount * 100.0)),
		Currency:       strings.ToUpper(strings.TrimSpace(parsed.Data.Currency)),
		RawStatus:      parsed.Data.Status,
		Status:         o.MapStatus(parsed.Data.Status),
		Sandbox:        parsed.Data.Sandbox,
	}, nil
}

// ParseWebhook mengurai payload IPN OxaPay.
func (o *OxaPay) ParseWebhook(body []byte) (*WebhookEvent, error) {
	var raw struct {
		TrackID   json.RawMessage `json:"track_id"`
		OrderID   string          `json:"order_id"`
		Status    string          `json:"status"`
		Type      string          `json:"type"`
		Amount    float64         `json:"amount"`
		Value     float64         `json:"value"`
		SentValue float64         `json:"sent_value"`
		Currency  string          `json:"currency"`
		Date      int64           `json:"date"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return nil, fmt.Errorf("membaca webhook kripto: %w", err)
	}
	if kind := strings.ToLower(strings.TrimSpace(raw.Type)); kind != "" && kind != "invoice" && kind != "payment" {
		return nil, fmt.Errorf("jenis webhook kripto %q tidak didukung", raw.Type)
	}
	if strings.TrimSpace(raw.OrderID) == "" {
		return nil, errors.New("webhook kripto tanpa order_id")
	}
	trackID := rawJSONString(raw.TrackID)
	if trackID == "" {
		trackID = raw.OrderID
	}

	// Saat payer membayar dengan koin non-USD (mis. POL/BTC), `amount` bernilai
	// jumlah koin tersebut sementara `value` adalah nilai ekuivalen USD.
	usdVal := raw.Value
	if isUSDLike(raw.Currency) && raw.Amount > 0 {
		usdVal = raw.Amount
	} else if usdVal <= 0 {
		if raw.SentValue > 0 {
			usdVal = raw.SentValue
		} else if raw.Amount > 0 {
			usdVal = raw.Amount
		}
	}

	paidAt := o.now()
	if raw.Date > 0 {
		paidAt = time.Unix(raw.Date, 0).UTC()
	}

	return &WebhookEvent{
		TransactionID:  trackID,
		InvoiceNumber:  strings.TrimSpace(raw.OrderID),
		AmountUSDCents: int64(math.Round(usdVal * 100.0)),
		Currency:       "USD",
		Status:         o.MapStatus(raw.Status),
		PaidAt:         paidAt,
	}, nil
}

// MapStatus memetakan status OxaPay ke status internal.
// Status "paying" sengaja tetap StatusPending karena transaksi baru masuk mempool.
func (o *OxaPay) MapStatus(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "paid", "manual_accept":
		return StatusPaid
	case "expired":
		return StatusExpired
	case "refunded":
		return StatusRefunded
	case "failed", "cancelled", "canceled":
		return StatusCancelled
	default:
		return StatusPending
	}
}

// RequestRefund mencatat refund manual (pengembalian dana kripto diproses manual dari dashboard).
func (o *OxaPay) RequestRefund(_ context.Context, transactionID string, _ int64, _ string) error {
	if strings.TrimSpace(transactionID) == "" {
		return errors.New("transaksi tidak dikenal")
	}
	return nil
}

func isUSDLike(currency string) bool {
	c := strings.ToUpper(strings.TrimSpace(currency))
	return c == "USD" || c == "USDT" || c == "USDC"
}

func rawJSONString(raw json.RawMessage) string {
	s := strings.TrimSpace(string(raw))
	s = strings.Trim(s, `"`)
	if s == "null" {
		return ""
	}
	return strings.TrimSpace(s)
}
