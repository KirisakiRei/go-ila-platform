package payment

import (
	"context"
	"fmt"
	"strings"

	"ila/backend/internal/config"
)

// Nama adapter yang dikenali untuk rail fiat dan crypto.
const (
	ProviderPakasir = "pakasir"
	ProviderDuitku  = "duitku"
	ProviderOxaPay  = "oxapay"
	// ProviderManual menonaktifkan pembayaran daring: tagihan tetap bisa
	// diterbitkan, lalu dilunasi lewat "catat pembayaran manual" di panel admin.
	ProviderManual = "manual"
	ProviderOff    = "off"
)

// Registry menyimpan gateway aktif per rail agar sistem mendukung pembayaran
// hybrid (fiat IDR + crypto USDT) tanpa mengikat service billing ke merek PG.
type Registry struct {
	Fiat   Gateway
	Crypto Gateway
}

// NewSingleRegistry membungkus satu gateway sebagai rail fiat (dipakai di unit test lama).
func NewSingleRegistry(fiat Gateway) *Registry {
	return &Registry{Fiat: fiat}
}

// NewRegistryFromConfig merangkai rail fiat dan crypto dari konfigurasi.
func NewRegistryFromConfig(cfg *config.Config) (*Registry, error) {
	fiat, err := newFiatFromConfig(cfg)
	if err != nil {
		return nil, err
	}
	crypto, err := newCryptoFromConfig(cfg)
	if err != nil {
		return nil, err
	}
	return &Registry{Fiat: fiat, Crypto: crypto}, nil
}

// NewFromConfig mempertahankan pemanggil lama dengan mengembalikan gateway fiat aktif.
func NewFromConfig(cfg *config.Config) (Gateway, error) {
	return newFiatFromConfig(cfg)
}

func newFiatFromConfig(cfg *config.Config) (Gateway, error) {
	provider := strings.ToLower(strings.TrimSpace(cfg.PaymentFiatProvider))
	if provider == "" {
		provider = strings.ToLower(strings.TrimSpace(cfg.PaymentProvider))
	}
	switch provider {
	case "", ProviderPakasir:
		return NewPakasir(cfg.PakasirBaseURL, cfg.PakasirSlug, cfg.PakasirAPIKey, cfg.PakasirWebhookKey), nil
	case ProviderDuitku:
		basePublic := strings.TrimRight(strings.TrimSpace(cfg.PublicURL), "/")
		callbackURL := strings.TrimSpace(cfg.DuitkuCallbackURL)
		if callbackURL == "" && basePublic != "" {
			callbackURL = basePublic + "/api/v1/webhook/payment/fiat"
		}
		returnURL := strings.TrimSpace(cfg.DuitkuReturnURL)
		if returnURL == "" && basePublic != "" {
			returnURL = basePublic + "/langganan"
		}
		return NewDuitku(
			cfg.DuitkuEnv,
			cfg.DuitkuBaseURL,
			cfg.DuitkuMerchantCode,
			cfg.DuitkuAPIKey,
			callbackURL,
			returnURL,
		), nil
	case ProviderManual, ProviderOff:
		return NewManual(), nil
	default:
		return nil, fmt.Errorf("PAYMENT_FIAT_PROVIDER %q belum dikenal", provider)
	}
}

func newCryptoFromConfig(cfg *config.Config) (Gateway, error) {
	provider := strings.ToLower(strings.TrimSpace(cfg.PaymentCryptoProvider))
	switch provider {
	case "", ProviderOff, ProviderManual:
		return nil, nil
	case ProviderOxaPay:
		basePublic := strings.TrimRight(strings.TrimSpace(cfg.PublicURL), "/")
		callbackURL := strings.TrimSpace(cfg.OxaPayCallbackURL)
		if callbackURL == "" && basePublic != "" {
			callbackURL = basePublic + "/api/v1/webhook/payment/crypto"
		}
		returnURL := strings.TrimSpace(cfg.OxaPayReturnURL)
		if returnURL == "" && basePublic != "" {
			returnURL = basePublic + "/langganan"
		}
		return NewOxaPay(
			cfg.OxaPayBaseURL,
			cfg.OxaPayMerchantAPIKey,
			callbackURL,
			returnURL,
			cfg.PaymentCryptoNetwork,
			cfg.PaymentCryptoSandbox,
			cfg.OxaPayFeePaidByPayer,
			cfg.OxaPayUnderPaidCoverage,
		), nil
	default:
		return nil, fmt.Errorf("PAYMENT_CRYPTO_PROVIDER %q belum dikenal", provider)
	}
}

// ResolveRail menentukan rail ("fiat" atau "crypto") berdasarkan kode metode bayar.
func ResolveRail(paymentMethod string) string {
	code := strings.ToUpper(strings.TrimSpace(paymentMethod))
	if strings.HasPrefix(code, "CRYPTO_") || code == "USDT" || code == "USDT_BEP20" {
		return RailCrypto
	}
	return RailFiat
}

// ForRail mengembalikan gateway aktif untuk rail tertentu.
func (r *Registry) ForRail(rail string) Gateway {
	if r == nil {
		return nil
	}
	if strings.EqualFold(strings.TrimSpace(rail), RailCrypto) {
		return r.Crypto
	}
	return r.Fiat
}

// ListPaymentMethods menggabungkan seluruh metode aktif dari rail fiat dan crypto.
func (r *Registry) ListPaymentMethods(ctx context.Context, amountIDR int64) ([]PaymentMethodOption, error) {
	if r == nil {
		return []PaymentMethodOption{}, nil
	}
	out := make([]PaymentMethodOption, 0, 8)
	if lister, ok := r.Fiat.(MethodLister); ok {
		items, err := lister.ListPaymentMethods(ctx, amountIDR)
		if err == nil {
			for i := range items {
				if items[i].Rail == "" {
					items[i].Rail = RailFiat
				}
				if items[i].Currency == "" {
					items[i].Currency = "IDR"
				}
			}
			out = append(out, items...)
		}
	}
	if lister, ok := r.Crypto.(MethodLister); ok {
		items, err := lister.ListPaymentMethods(ctx, 0)
		if err == nil {
			for i := range items {
				if items[i].Rail == "" {
					items[i].Rail = RailCrypto
				}
				if items[i].Currency == "" {
					items[i].Currency = "USD"
				}
			}
			out = append(out, items...)
		}
	}
	return out, nil
}
