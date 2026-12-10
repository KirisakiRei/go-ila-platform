// Package payment membungkus gateway pembayaran agar kode lain tidak tahu
// merek gateway (plans/08 §6). Adapter yang tersedia: Pakasir.
package payment

import (
	"context"
	"errors"
	"time"
)

// Rail pembayaran generik agar layer billing tidak bergantung pada merek gateway.
const (
	RailFiat   = "fiat"
	RailCrypto = "crypto"
)

// Status internal. Nama gateway dipetakan ke nilai ini lebih dulu.
const (
	StatusPending   = "pending"
	StatusPaid      = "paid"
	StatusExpired   = "expired"
	StatusCancelled = "cancelled"
	StatusRefunded  = "refunded"
)

// Transaction adalah hasil pembuatan tagihan di gateway.
type Transaction struct {
	Reference     string
	PaymentURL    string
	PaymentMethod string
	VANumber      string
	QRString      string
	Currency      string
	FeeIDR        int64
	ExpiresAt     time.Time
}

// CreateInput membawa detail lengkap untuk gateway direct/hosted API
// pada rail fiat (IDR) maupun rail crypto (USD cents).
type CreateInput struct {
	InvoiceNumber  string
	AmountIDR      int64
	AmountUSDCents int64
	PaymentMethod  string
	CustomerEmail  string
	CustomerName   string
	ProductDetails string
	ExpiryMinutes  int
}

// DirectGateway adalah ekstensi opsional untuk gateway yang mendukung
// pembuatan tagihan langsung per metode pembayaran (VA / QRIS / E-Wallet).
type DirectGateway interface {
	CreateDirectTransaction(ctx context.Context, input CreateInput) (*Transaction, error)
}

// PaymentMethodOption menjelaskan satu channel pembayaran yang bisa dipilih
// pelanggan pada halaman checkout.
type PaymentMethodOption struct {
	Code          string `json:"code"`
	Name          string `json:"name"`
	Category      string `json:"category"`           // "qris" | "va" | "ewallet" | "crypto"
	Rail          string `json:"rail,omitempty"`     // "fiat" | "crypto"
	Currency      string `json:"currency,omitempty"` // "IDR" | "USD"
	Description   string `json:"description"`
	FeeIDR        int64  `json:"fee_idr"`
	FeeByCustomer bool   `json:"fee_by_customer"`
	ImageURL      string `json:"image_url,omitempty"`
}

// MethodLister adalah ekstensi opsional untuk gateway yang menyediakan daftar
// metode pembayaran beserta biaya layanannya secara dinamis.
type MethodLister interface {
	ListPaymentMethods(ctx context.Context, amountIDR int64) ([]PaymentMethodOption, error)
}

// WebhookEvent adalah isi webhook yang sudah diurai.
type WebhookEvent struct {
	TransactionID  string
	InvoiceNumber  string
	AmountIDR      int64
	AmountUSDCents int64
	Currency       string
	Status         string
	PaidAt         time.Time
}

// Gateway adalah antarmuka penyedia pembayaran. Implementasinya bisa diganti
// tanpa menyentuh service billing.
type Gateway interface {
	Name() string
	// CreateTransaction membuat tagihan dan mengembalikan URL pembayaran.
	CreateTransaction(ctx context.Context, invoiceNumber string, amountIDR int64) (*Transaction, error)
	// VerifyWebhook memastikan permintaan benar berasal dari gateway.
	// VerifyWebhook memastikan permintaan benar berasal dari gateway.
	// Gateway tanpa tanda tangan wajib memverifikasi balik ke sumbernya.
	VerifyWebhook(ctx context.Context, header map[string]string, body []byte) error
	// ParseWebhook mengurai isi webhook menjadi kejadian yang bisa diproses.
	ParseWebhook(body []byte) (*WebhookEvent, error)
	// MapStatus memetakan status gateway ke status internal.
	MapStatus(raw string) string
	// RequestRefund mengajukan pengembalian dana secara manual.
	RequestRefund(ctx context.Context, transactionID string, amountIDR int64, reason string) error
}

// ErrDisabled menandai gateway yang belum dikonfigurasi.
var ErrDisabled = errors.New("gateway pembayaran belum dikonfigurasi")

// VerifiedTransaction adalah status pembayaran yang sudah dikonfirmasi
// langsung oleh gateway, bukan dari isi webhook.
type VerifiedTransaction struct {
	OrderID   string
	AmountIDR int64
	RawStatus string
}
