package payment

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	duitkuSandboxBaseURL    = "https://sandbox.duitku.com"
	duitkuProductionBaseURL = "https://passport.duitku.com"
)

// duitkuChannelMeta menyimpan katalog 7 channel aktif yang diizinkan pada checkout.
// Semua biaya layanan ditanggung customer kecuali QRIS ShopeePay (SP).
type duitkuChannelMeta struct {
	Code          string
	Name          string
	Category      string
	Description   string
	FeeByCustomer bool
	ExpiryMinutes int
}

var duitkuAllowedChannels = []duitkuChannelMeta{
	{
		Code:          "SP",
		Name:          "QRIS (ShopeePay)",
		Category:      "qris",
		Description:   "Scan pakai semua bank & e-wallet · Gratis biaya layanan",
		FeeByCustomer: false,
		ExpiryMinutes: 15,
	},
	{
		Code:          "BC",
		Name:          "BCA Virtual Account",
		Category:      "va",
		Description:   "Transfer via myBCA, BCA mobile, atau ATM BCA",
		FeeByCustomer: true,
		ExpiryMinutes: 1440,
	},
	{
		Code:          "BR",
		Name:          "BRI Virtual Account (BRIVA)",
		Category:      "va",
		Description:   "Transfer via BRImo atau ATM BRI",
		FeeByCustomer: true,
		ExpiryMinutes: 1440,
	},
	{
		Code:          "BV",
		Name:          "BSI Virtual Account",
		Category:      "va",
		Description:   "Transfer via BYOND / BSI Mobile atau ATM BSI",
		FeeByCustomer: true,
		ExpiryMinutes: 1440,
	},
	{
		Code:          "M2",
		Name:          "Mandiri Virtual Account",
		Category:      "va",
		Description:   "Transfer via Livin' by Mandiri atau ATM Mandiri",
		FeeByCustomer: true,
		ExpiryMinutes: 1440,
	},
	{
		Code:          "DA",
		Name:          "DANA",
		Category:      "ewallet",
		Description:   "Bayar langsung lewat aplikasi DANA",
		FeeByCustomer: true,
		ExpiryMinutes: 1440,
	},
	{
		Code:          "SA",
		Name:          "ShopeePay",
		Category:      "ewallet",
		Description:   "Bayar langsung lewat aplikasi Shopee / ShopeePay",
		FeeByCustomer: true,
		ExpiryMinutes: 15,
	},
}

func findDuitkuChannel(code string) (duitkuChannelMeta, bool) {
	c := strings.ToUpper(strings.TrimSpace(code))
	for _, ch := range duitkuAllowedChannels {
		if ch.Code == c {
			return ch, true
		}
	}
	return duitkuChannelMeta{}, false
}

// Duitku adalah adapter gateway pembayaran Duitku Merchant API v2 (Direct / White-Label).
//
// Menggunakan HMAC-SHA256 (standar resmi Duitku per April 2026) dan signatureVersion "2"
// untuk request transaksi serta verifikasi balik ke transactionStatus saat callback masuk.
type Duitku struct {
	Env          string
	BaseURL      string
	MerchantCode string
	APIKey       string
	CallbackURL  string
	ReturnURL    string
	HTTP         *http.Client
	Now          func() time.Time
}

// NewDuitku menyusun adapter Duitku berdasarkan environment (sandbox/production).
func NewDuitku(env, baseURL, merchantCode, apiKey, callbackURL, returnURL string) *Duitku {
	resolvedEnv := "sandbox"
	if strings.EqualFold(strings.TrimSpace(env), "production") {
		resolvedEnv = "production"
	}
	resolvedBase := strings.TrimSpace(baseURL)
	if resolvedBase == "" {
		if resolvedEnv == "production" {
			resolvedBase = duitkuProductionBaseURL
		} else {
			resolvedBase = duitkuSandboxBaseURL
		}
	}
	return &Duitku{
		Env:          resolvedEnv,
		BaseURL:      strings.TrimRight(resolvedBase, "/"),
		MerchantCode: strings.TrimSpace(merchantCode),
		APIKey:       strings.TrimSpace(apiKey),
		CallbackURL:  strings.TrimSpace(callbackURL),
		ReturnURL:    strings.TrimSpace(returnURL),
		HTTP:         &http.Client{Timeout: 15 * time.Second},
		Now:          func() time.Time { return time.Now().UTC() },
	}
}

// Name mengembalikan nama adapter.
func (d *Duitku) Name() string {
	return ProviderDuitku
}

// Ready menandai apakah merchant code dan API key sudah terisi.
func (d *Duitku) Ready() bool {
	return d.MerchantCode != "" && d.APIKey != ""
}

// IsSandbox melaporkan apakah gateway berjalan di lingkungan sandbox Duitku.
func (d *Duitku) IsSandbox() bool {
	return strings.ToLower(strings.TrimSpace(d.Env)) != "production"
}

func (d *Duitku) signHMAC(plain string) string {
	mac := hmac.New(sha256.New, []byte(d.APIKey))
	mac.Write([]byte(plain))
	return hex.EncodeToString(mac.Sum(nil))
}

// ListPaymentMethods mengambil daftar 7 channel aktif beserta biaya layanan dari Duitku.
// Jika Duitku belum dikonfigurasi atau gagal dihubungi, mengembalikan katalog default
// agar halaman checkout tetap bisa ditampilkan di preview/sandbox.
func (d *Duitku) ListPaymentMethods(ctx context.Context, amountIDR int64) ([]PaymentMethodOption, error) {
	fees := map[string]int64{}
	images := map[string]string{}

	if d.Ready() && amountIDR > 0 {
		if liveFees, liveImages, err := d.fetchPaymentMethods(ctx, amountIDR); err == nil {
			fees = liveFees
			images = liveImages
		}
	}

	out := make([]PaymentMethodOption, 0, len(duitkuAllowedChannels))
	for _, ch := range duitkuAllowedChannels {
		fee := fees[ch.Code]
		if !ch.FeeByCustomer {
			fee = 0
		}
		out = append(out, PaymentMethodOption{
			Code:          ch.Code,
			Name:          ch.Name,
			Category:      ch.Category,
			Description:   ch.Description,
			FeeIDR:        fee,
			FeeByCustomer: ch.FeeByCustomer,
			ImageURL:      images[ch.Code],
		})
	}
	return out, nil
}

func (d *Duitku) fetchPaymentMethods(ctx context.Context, amountIDR int64) (map[string]int64, map[string]string, error) {
	wib := time.FixedZone("WIB", 7*3600)
	datetime := d.Now().In(wib).Format("2006-01-02 15:04:05")
	amountStr := strconv.FormatInt(amountIDR, 10)
	sig := d.signHMAC(d.MerchantCode + amountStr + datetime)

	payload := map[string]any{
		"merchantcode": d.MerchantCode,
		"amount":       amountIDR,
		"datetime":     datetime,
		"signature":    sig,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, nil, err
	}

	endpoint := d.BaseURL + "/webapi/api/merchant/paymentmethod/getpaymentmethod"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return nil, nil, err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := d.HTTP.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, nil, fmt.Errorf("duitku getpaymentmethod status %d", resp.StatusCode)
	}

	var parsed struct {
		PaymentFee []struct {
			PaymentMethod string `json:"paymentMethod"`
			PaymentName   string `json:"paymentName"`
			PaymentImage  string `json:"paymentImage"`
			TotalFee      string `json:"totalFee"`
		} `json:"paymentFee"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, nil, err
	}

	fees := make(map[string]int64, len(parsed.PaymentFee))
	images := make(map[string]string, len(parsed.PaymentFee))
	for _, item := range parsed.PaymentFee {
		code := strings.ToUpper(strings.TrimSpace(item.PaymentMethod))
		if code == "" {
			continue
		}
		if f, err := parseAmountString(item.TotalFee); err == nil {
			fees[code] = f
		}
		images[code] = item.PaymentImage
	}
	return fees, images, nil
}

// CreateTransaction memenuhi antarmuka Gateway standar dengan metode default QRIS (SP).
func (d *Duitku) CreateTransaction(ctx context.Context, invoiceNumber string, amountIDR int64) (*Transaction, error) {
	return d.CreateDirectTransaction(ctx, CreateInput{
		InvoiceNumber: invoiceNumber,
		AmountIDR:     amountIDR,
		PaymentMethod: "SP",
	})
}

// CreateDirectTransaction memanggil POST /webapi/api/merchant/v2/inquiry menggunakan
// signatureVersion "2" (HMAC-SHA256) untuk menghasilkan vaNumber, qrString, atau paymentUrl.
func (d *Duitku) CreateDirectTransaction(ctx context.Context, input CreateInput) (*Transaction, error) {
	if !d.Ready() {
		return nil, ErrDisabled
	}

	methodCode := strings.ToUpper(strings.TrimSpace(input.PaymentMethod))
	if methodCode == "" {
		methodCode = "SP"
	}
	ch, ok := findDuitkuChannel(methodCode)
	if !ok {
		return nil, fmt.Errorf("metode pembayaran %q tidak didukung", methodCode)
	}

	email := strings.TrimSpace(input.CustomerEmail)
	if email == "" {
		email = "customer@rekavia.com"
	}
	customerName := strings.TrimSpace(input.CustomerName)
	if customerName == "" {
		customerName = "Pelanggan ILA"
	}
	productDetails := strings.TrimSpace(input.ProductDetails)
	if productDetails == "" {
		productDetails = "Langganan ILA Platform " + input.InvoiceNumber
	}

	expiryMinutes := input.ExpiryMinutes
	if expiryMinutes <= 0 {
		expiryMinutes = ch.ExpiryMinutes
	}

	amountStr := strconv.FormatInt(input.AmountIDR, 10)
	// Formula HMAC-SHA256 V2 sesuai dokumentasi Duitku v2/inquiry:
	// merchantCode + merchantOrderId + paymentAmount + email + paymentMethod
	sig := d.signHMAC(d.MerchantCode + input.InvoiceNumber + amountStr + email + ch.Code)

	// Cari estimasi fee customer (0 untuk SP) agar tersimpan bersama invoice.
	var feeIDR int64
	if ch.FeeByCustomer {
		if liveFees, _, err := d.fetchPaymentMethods(ctx, input.AmountIDR); err == nil {
			feeIDR = liveFees[ch.Code]
		}
	}

	reqPayload := map[string]any{
		"merchantCode":     d.MerchantCode,
		"paymentAmount":    input.AmountIDR,
		"paymentMethod":    ch.Code,
		"merchantOrderId":  input.InvoiceNumber,
		"productDetails":   productDetails,
		"email":            email,
		"customerVaName":   customerName,
		"callbackUrl":      d.CallbackURL,
		"returnUrl":        d.ReturnURL,
		"signature":        sig,
		"signatureVersion": "2",
		"expiryPeriod":     expiryMinutes,
	}
	raw, err := json.Marshal(reqPayload)
	if err != nil {
		return nil, fmt.Errorf("menyusun permintaan duitku: %w", err)
	}

	endpoint := d.BaseURL + "/webapi/api/merchant/v2/inquiry"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("membuat request duitku: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := d.HTTP.Do(req)
	if err != nil {
		return nil, fmt.Errorf("menghubungi duitku: %w", err)
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("duitku menolak tagihan (status %d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var res struct {
		MerchantCode  string `json:"merchantCode"`
		Reference     string `json:"reference"`
		PaymentURL    string `json:"paymentUrl"`
		VANumber      string `json:"vaNumber"`
		QRString      string `json:"qrString"`
		Amount        string `json:"amount"`
		StatusCode    string `json:"statusCode"`
		StatusMessage string `json:"statusMessage"`
	}
	if err := json.Unmarshal(body, &res); err != nil {
		return nil, fmt.Errorf("membaca balasan duitku: %w", err)
	}
	if res.StatusCode != "" && res.StatusCode != "00" {
		return nil, fmt.Errorf("duitku status %s: %s", res.StatusCode, res.StatusMessage)
	}
	if res.Reference == "" && res.PaymentURL == "" && res.VANumber == "" && res.QRString == "" {
		return nil, errors.New("duitku tidak mengembalikan data pembayaran")
	}
	if ch.FeeByCustomer {
		if returnedAmt, err := parseAmountString(res.Amount); err == nil && returnedAmt > input.AmountIDR {
			feeIDR = returnedAmt - input.AmountIDR
		}
	}
	return &Transaction{
		Reference:     res.Reference,
		PaymentURL:    res.PaymentURL,
		PaymentMethod: ch.Code,
		VANumber:      strings.TrimSpace(res.VANumber),
		QRString:      strings.TrimSpace(res.QRString),
		FeeIDR:        feeIDR,
		ExpiresAt:     d.Now().Add(time.Duration(expiryMinutes) * time.Minute),
	}, nil
}

type duitkuCallback struct {
	MerchantCode     string `json:"merchantCode"`
	Amount           string `json:"amount"`
	MerchantOrderID  string `json:"merchantOrderId"`
	ProductDetail    string `json:"productDetail"`
	AdditionalParam  string `json:"additionalParam"`
	PaymentCode      string `json:"paymentCode"`
	ResultCode       string `json:"resultCode"`
	MerchantUserID   string `json:"merchantUserId"`
	Reference        string `json:"reference"`
	Signature        string `json:"signature"`
	PublisherOrderID string `json:"publisherOrderId"`
}

func decodeDuitkuCallback(body []byte) (*duitkuCallback, error) {
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 {
		return nil, errors.New("isi callback duitku kosong")
	}
	if trimmed[0] == '{' {
		var cb duitkuCallback
		if err := json.Unmarshal(trimmed, &cb); err != nil {
			return nil, fmt.Errorf("format json callback duitku tidak sah: %w", err)
		}
		return &cb, nil
	}
	vals, err := url.ParseQuery(string(trimmed))
	if err != nil {
		return nil, fmt.Errorf("format form callback duitku tidak sah: %w", err)
	}
	return &duitkuCallback{
		MerchantCode:     vals.Get("merchantCode"),
		Amount:           vals.Get("amount"),
		MerchantOrderID:  vals.Get("merchantOrderId"),
		ProductDetail:    vals.Get("productDetail"),
		AdditionalParam:  vals.Get("additionalParam"),
		PaymentCode:      vals.Get("paymentCode"),
		ResultCode:       vals.Get("resultCode"),
		MerchantUserID:   vals.Get("merchantUserId"),
		Reference:        vals.Get("reference"),
		Signature:        vals.Get("signature"),
		PublisherOrderID: vals.Get("publisherOrderId"),
	}, nil
}

// VerifyWebhook memeriksa tanda tangan HMAC-SHA256 V2 (tanpa fallback V1) dengan
// constant-time comparison, lalu melakukan verifikasi balik ke endpoint
// transactionStatus Duitku untuk memastikan status, nominal, dan referensi cocok.
func (d *Duitku) VerifyWebhook(ctx context.Context, _ map[string]string, body []byte) error {
	if !d.Ready() {
		return ErrDisabled
	}
	cb, err := decodeDuitkuCallback(body)
	if err != nil {
		return err
	}
	if cb.MerchantCode == "" || cb.MerchantOrderID == "" || cb.Amount == "" || cb.Signature == "" {
		return errors.New("parameter callback duitku tidak lengkap")
	}
	if cb.MerchantCode != d.MerchantCode {
		return errors.New("merchantCode callback tidak cocok")
	}
	got := strings.ToLower(strings.TrimSpace(cb.Signature))
	sigV2 := d.signHMAC(
		cb.MerchantCode + cb.Amount + cb.MerchantOrderID +
			cb.Reference + cb.PaymentCode + cb.ResultCode + cb.PublisherOrderID,
	)
	if !hmac.Equal([]byte(got), []byte(sigV2)) {
		return errors.New("tanda tangan callback duitku v2 tidak sah")
	}

	cbAmount, err := parseAmountString(cb.Amount)
	if err != nil || cbAmount <= 0 {
		return errors.New("nominal callback duitku tidak valid")
	}

	// Verifikasi balik langsung ke server Duitku (transactionStatus).
	status, err := d.CheckTransactionStatus(ctx, cb.MerchantOrderID)
	if err != nil {
		return fmt.Errorf("verifikasi balik duitku gagal: %w", err)
	}
	if cb.ResultCode == "00" && status.StatusCode != "00" {
		return fmt.Errorf("status transaksi duitku belum lunas (code=%s)", status.StatusCode)
	}
	// Tolak callback gagal bila server Duitku sebenarnya melaporkan transaksi sudah lunas.
	if cb.ResultCode == "01" && status.StatusCode == "00" {
		return errors.New("status callback gagal bertentangan dengan server duitku")
	}
	if status.Amount != "" {
		serverAmount, err := parseAmountString(status.Amount)
		if err != nil || serverAmount != cbAmount {
			return fmt.Errorf("nominal callback (%d) tidak cocok dengan server duitku (%s)", cbAmount, status.Amount)
		}
	}
	if cb.Reference != "" && status.Reference != "" && strings.TrimSpace(cb.Reference) != strings.TrimSpace(status.Reference) {
		return errors.New("referensi callback tidak cocok dengan server duitku")
	}
	return nil
}

// DuitkuTransactionStatus adalah respons dari POST /webapi/api/merchant/transactionStatus.
type DuitkuTransactionStatus struct {
	MerchantOrderID string `json:"merchantOrderId"`
	Reference       string `json:"reference"`
	Amount          string `json:"amount"`
	Fee             string `json:"fee"`
	StatusCode      string `json:"statusCode"`
	StatusMessage   string `json:"statusMessage"`
}

// CheckTransactionStatus memeriksa status transaksi langsung ke server Duitku.
func (d *Duitku) CheckTransactionStatus(ctx context.Context, merchantOrderID string) (*DuitkuTransactionStatus, error) {
	if !d.Ready() {
		return nil, ErrDisabled
	}
	sig := d.signHMAC(d.MerchantCode + merchantOrderID)
	form := url.Values{}
	form.Set("merchantCode", d.MerchantCode)
	form.Set("merchantOrderId", merchantOrderID)
	form.Set("signature", sig)

	endpoint := d.BaseURL + "/webapi/api/merchant/transactionStatus"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := d.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("duitku transactionStatus status %d", resp.StatusCode)
	}

	var parsed DuitkuTransactionStatus
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, err
	}
	return &parsed, nil
}

// ParseWebhook mengurai callback Duitku menjadi WebhookEvent internal.
func (d *Duitku) ParseWebhook(body []byte) (*WebhookEvent, error) {
	cb, err := decodeDuitkuCallback(body)
	if err != nil {
		return nil, err
	}
	if cb.MerchantOrderID == "" {
		return nil, errors.New("merchantOrderId kosong pada callback duitku")
	}
	amountIDR, err := parseAmountString(cb.Amount)
	if err != nil {
		return nil, fmt.Errorf("nominal callback duitku tidak sah: %w", err)
	}
	txnID := strings.TrimSpace(cb.Reference)
	if txnID == "" {
		txnID = strings.TrimSpace(cb.PublisherOrderID)
	}
	if txnID == "" {
		txnID = cb.MerchantOrderID
	}

	status := d.MapStatus(cb.ResultCode)
	// Pada callback Duitku, resultCode "01" berarti Failed (berbeda dengan
	// transactionStatus di mana "01" berarti Process).
	if cb.ResultCode == "01" {
		status = StatusCancelled
	}

	return &WebhookEvent{
		TransactionID: txnID,
		InvoiceNumber: cb.MerchantOrderID,
		AmountIDR:     amountIDR,
		Status:        status,
		PaidAt:        d.Now(),
	}, nil
}

// MapStatus memetakan kode status Duitku ke status internal.
func (d *Duitku) MapStatus(raw string) string {
	switch strings.ToUpper(strings.TrimSpace(raw)) {
	case "00", "SUCCESS", "PAID":
		return StatusPaid
	case "01", "PROCESS", "PENDING":
		return StatusPending
	case "02", "FAILED", "CANCELLED", "CANCELED":
		return StatusCancelled
	case "EXPIRED":
		return StatusExpired
	default:
		return StatusPending
	}
}

// RequestRefund bersifat manual melalui dashboard merchant Duitku.
func (d *Duitku) RequestRefund(_ context.Context, _ string, _ int64, _ string) error {
	return nil
}

func parseAmountString(raw string) (int64, error) {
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
