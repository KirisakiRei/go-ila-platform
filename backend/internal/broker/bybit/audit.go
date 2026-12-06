package bybit

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

// ErrUnsafePermissions menandakan API Key Bybit memiliki izin berbahaya (Withdraw/Transfer)
// atau belum memenuhi persyaratan keamanan (IP Whitelist / Contract Trade / One-Way Mode).
var ErrUnsafePermissions = errors.New("izin API Key Bybit tidak memenuhi syarat keamanan")

// AuditResult memuat ringkasan verifikasi akun Bybit V5 Linear.
type AuditResult struct {
	AccountType      string // "UNIFIED" | "CONTRACT"
	WalletBalance    float64
	Equity           float64
	AvailableBalance float64
}

// AuditOptions memungkinkan override URL/HTTP client pada pengujian.
type AuditOptions struct {
	BaseURL    string
	HTTPClient *http.Client
}

// AuditAPIKey menjalankan verifikasi keamanan Lapis 2 sebelum kredensial Bybit disimpan:
//  1. Memeriksa izin & IP Whitelist via GET /v5/user/query-api (tolak read-only,
//     IP kosong/wildcard '*', izin Withdraw/Transfer, dan tanpa ContractTrade/Derivatives).
//  2. Memverifikasi akses saldo USDT via GET /v5/account/wallet-balance (UNIFIED / CONTRACT).
//  3. Memastikan posisi terbuka tidak memakai Hedge Mode (positionIdx 1/2).
func AuditAPIKey(ctx context.Context, apiKey, apiSecret string, opts AuditOptions) (*AuditResult, error) {
	apiKey = strings.TrimSpace(apiKey)
	apiSecret = strings.TrimSpace(apiSecret)
	if apiKey == "" || apiSecret == "" {
		return nil, fmt.Errorf("%w: API Key dan API Secret wajib diisi", ErrUnsafePermissions)
	}

	tr := newTransport(opts.BaseURL, opts.HTTPClient)
	tr.setCredentials(apiKey, apiSecret)
	defer tr.clearCredentials()

	_ = tr.syncTime(ctx)

	var apiInfo struct {
		ReadOnly    int                 `json:"readOnly"`
		IPs         []string            `json:"ips"`
		Permissions map[string][]string `json:"permissions"`
	}
	if err := tr.doSignedGet(ctx, "/v5/user/query-api", nil, &apiInfo); err != nil {
		return nil, fmt.Errorf("gagal memeriksa izin API Key Bybit: %w", err)
	}

	if apiInfo.ReadOnly != 0 {
		return nil, fmt.Errorf("%w: API Key Bybit masih Read-Only; aktifkan izin Read-Write untuk eksekusi Futures", ErrUnsafePermissions)
	}

	if !hasValidIPWhitelist(apiInfo.IPs) {
		return nil, fmt.Errorf("%w: Aktifkan IP Whitelist ke alamat IP server kami pada API Key Bybit", ErrUnsafePermissions)
	}

	hasContractOrder := false
	hasContractPos := false
	hasDerivatives := false
	for group, perms := range apiInfo.Permissions {
		groupLower := strings.ToLower(strings.TrimSpace(group))
		for _, p := range perms {
			pl := strings.ToLower(strings.TrimSpace(p))
			if pl == "" {
				continue
			}
			if strings.Contains(pl, "withdraw") || strings.Contains(pl, "transfer") {
				return nil, fmt.Errorf("%w: Demi keamanan dana Anda, matikan izin Withdraw dan Transfer pada API Key Bybit", ErrUnsafePermissions)
			}
			if groupLower == "contracttrade" {
				if pl == "order" {
					hasContractOrder = true
				}
				if pl == "position" {
					hasContractPos = true
				}
			}
			if groupLower == "derivatives" && strings.Contains(pl, "derivative") {
				hasDerivatives = true
			}
		}
	}
	if !((hasContractOrder && hasContractPos) || hasDerivatives) {
		return nil, fmt.Errorf("%w: Aktifkan izin Contract Trade (Orders & Positions) pada API Key Bybit", ErrUnsafePermissions)
	}

	acctType, bal, eq, avail, err := fetchWalletBalance(ctx, tr, "")
	if err != nil {
		return nil, fmt.Errorf("gagal mengakses saldo akun Bybit Futures (pastikan IP server sudah di-whitelist): %w", err)
	}

	if err := checkOneWayMode(ctx, tr); err != nil {
		return nil, err
	}

	return &AuditResult{
		AccountType:      acctType,
		WalletBalance:    bal,
		Equity:           eq,
		AvailableBalance: avail,
	}, nil
}

func hasValidIPWhitelist(ips []string) bool {
	valid := 0
	for _, raw := range ips {
		ip := strings.TrimSpace(raw)
		if ip == "" {
			continue
		}
		if ip == "*" || ip == "0.0.0.0" || ip == "0.0.0.0/0" {
			return false
		}
		valid++
	}
	return valid > 0
}

func checkOneWayMode(ctx context.Context, tr *transport) error {
	var resp struct {
		List []struct {
			PositionIdx int    `json:"positionIdx"`
			Size        string `json:"size"`
		} `json:"list"`
	}
	err := tr.doSignedGet(ctx, "/v5/position/list", url.Values{
		"category":   {"linear"},
		"settleCoin": {"USDT"},
	}, &resp)
	if err != nil {
		return fmt.Errorf("gagal memeriksa mode posisi Bybit Futures: %w", err)
	}
	for _, p := range resp.List {
		sz, _ := strconv.ParseFloat(p.Size, 64)
		if sz > 0 && p.PositionIdx != 0 {
			return fmt.Errorf("%w: Akun Bybit Futures Anda memakai Hedge Mode. Ubah ke One-Way Mode di pengaturan posisi Bybit terlebih dahulu", ErrUnsafePermissions)
		}
	}
	return nil
}
