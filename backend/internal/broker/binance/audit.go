package binance

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
)

// ErrUnsafePermissions menandakan API Key memiliki izin berbahaya (Withdraw/Transfer)
// atau belum memenuhi persyaratan keamanan (IP Whitelist / Futures / One-Way Mode).
var ErrUnsafePermissions = errors.New("izin API Key Binance tidak memenuhi syarat keamanan")

// AuditResult memuat ringkasan verifikasi akun Binance USD-M Futures.
type AuditResult struct {
	WalletBalance    float64
	MarginBalance    float64
	AvailableBalance float64
}

// AuditOptions memungkinkan override URL/HTTP client pada pengujian.
type AuditOptions struct {
	FAPIBaseURL string
	SpotBaseURL string
	HTTPClient  *http.Client
}

// AuditAPIKey menjalankan verifikasi keamanan Lapis 2 sebelum kredensial disimpan:
//  1. Memeriksa izin API Key via GET /sapi/v1/account/apiRestrictions (tolak
//     Withdraw, Universal/Internal Transfer, non-IP-restricted, dan non-Futures).
//  2. Memverifikasi akses wallet USD-M Futures via GET /fapi/v2/account (sekaligus
//     membuktikan IP server berada pada IP Whitelist API Key).
//  3. Memastikan akun menggunakan One-Way Mode (bukan Hedge Mode).
func AuditAPIKey(ctx context.Context, apiKey, apiSecret string, opts AuditOptions) (*AuditResult, error) {
	apiKey = strings.TrimSpace(apiKey)
	apiSecret = strings.TrimSpace(apiSecret)
	if apiKey == "" || apiSecret == "" {
		return nil, fmt.Errorf("%w: API Key dan API Secret wajib diisi", ErrUnsafePermissions)
	}

	tr := newTransport(opts.FAPIBaseURL, opts.SpotBaseURL, opts.HTTPClient)
	tr.setCredentials(apiKey, apiSecret)
	defer tr.clearCredentials()

	_ = tr.syncTime(ctx)

	var restrictions struct {
		IPRestrict               bool `json:"ipRestrict"`
		EnableWithdrawals        bool `json:"enableWithdrawals"`
		EnableInternalTransfer   bool `json:"enableInternalTransfer"`
		PermitsUniversalTransfer bool `json:"permitsUniversalTransfer"`
		EnableFutures            bool `json:"enableFutures"`
		EnableReading            bool `json:"enableReading"`
	}
	if err := tr.doSigned(ctx, tr.spotBaseURL, http.MethodGet, "/sapi/v1/account/apiRestrictions", nil, &restrictions); err != nil {
		return nil, fmt.Errorf("gagal memeriksa izin API Key Binance: %w", err)
	}

	if restrictions.EnableWithdrawals {
		return nil, fmt.Errorf("%w: Demi keamanan dana Anda, matikan izin Withdrawals pada API Key Binance", ErrUnsafePermissions)
	}
	if restrictions.PermitsUniversalTransfer || restrictions.EnableInternalTransfer {
		return nil, fmt.Errorf("%w: Matikan izin Transfer dana pada API Key Binance", ErrUnsafePermissions)
	}
	if !restrictions.EnableFutures {
		return nil, fmt.Errorf("%w: Aktifkan izin Enable Futures pada API Key Binance", ErrUnsafePermissions)
	}
	if !restrictions.IPRestrict {
		return nil, fmt.Errorf("%w: Aktifkan IP Whitelist ke alamat IP server kami sebelum menghubungkan akun", ErrUnsafePermissions)
	}

	var acct struct {
		TotalWalletBalance string `json:"totalWalletBalance"`
		TotalMarginBalance string `json:"totalMarginBalance"`
		AvailableBalance   string `json:"availableBalance"`
	}
	if err := tr.doSigned(ctx, tr.fapiBaseURL, http.MethodGet, "/fapi/v2/account", nil, &acct); err != nil {
		return nil, fmt.Errorf("gagal mengakses akun Binance USD-M Futures (pastikan akun Futures aktif & IP server sudah di-whitelist): %w", err)
	}

	var dual struct {
		DualSidePosition bool `json:"dualSidePosition"`
	}
	if err := tr.doSigned(ctx, tr.fapiBaseURL, http.MethodGet, "/fapi/v1/positionSide/dual", nil, &dual); err != nil {
		return nil, fmt.Errorf("gagal memeriksa mode posisi Binance Futures: %w", err)
	}
	if dual.DualSidePosition {
		return nil, fmt.Errorf("%w: Akun Binance Futures Anda memakai Hedge Mode. Ubah ke One-Way Mode di pengaturan Binance Futures terlebih dahulu", ErrUnsafePermissions)
	}

	wallet, _ := strconv.ParseFloat(acct.TotalWalletBalance, 64)
	margin, _ := strconv.ParseFloat(acct.TotalMarginBalance, 64)
	avail, _ := strconv.ParseFloat(acct.AvailableBalance, 64)

	return &AuditResult{
		WalletBalance:    wallet,
		MarginBalance:    margin,
		AvailableBalance: avail,
	}, nil
}
