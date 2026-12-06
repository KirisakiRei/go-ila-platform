package okx

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
)

// ErrUnsafePermissions menandakan API Key OKX memiliki izin berbahaya (Withdraw/Transfer)
// atau belum memenuhi persyaratan keamanan (IP Whitelist / Trade / One-Way Mode / Futures Margin).
var ErrUnsafePermissions = errors.New("izin API Key OKX tidak memenuhi syarat keamanan")

// AuditResult memuat ringkasan verifikasi akun OKX V5 USDT-M SWAP.
type AuditResult struct {
	PositionMode     string
	AccountLevel     string
	WalletBalance    float64
	Equity           float64
	AvailableBalance float64
}

// AuditOptions memungkinkan override URL/HTTP client pada pengujian.
type AuditOptions struct {
	BaseURL    string
	HTTPClient *http.Client
}

type accountConfigItem struct {
	UID     string `json:"uid"`
	AcctLv  string `json:"acctLv"`  // 1=Simple(Spot), 2=Single-currency, 3=Multi-currency, 4=Portfolio
	PosMode string `json:"posMode"` // "net_mode" | "long_short_mode"
	Perm    string `json:"perm"`    // "read_only,trade" | "read_only,trade,withdraw"
	IP      string `json:"ip"`      // daftar IP dipisahkan koma
}

// AuditAPIKey menjalankan verifikasi keamanan Lapis 2 sebelum kredensial OKX disimpan:
//  1. Memeriksa izin, IP Whitelist, Position Mode (net_mode), dan Account Level
//     via GET /api/v5/account/config (tolak Withdraw/Transfer, non-Trade, non-IP-restricted,
//     Hedge Mode, dan akun Spot-only).
//  2. Memverifikasi akses saldo USDT via GET /api/v5/account/balance.
func AuditAPIKey(ctx context.Context, apiKey, apiSecret, passphrase string, opts AuditOptions) (*AuditResult, error) {
	apiKey = strings.TrimSpace(apiKey)
	apiSecret = strings.TrimSpace(apiSecret)
	passphrase = strings.TrimSpace(passphrase)
	if apiKey == "" || apiSecret == "" || passphrase == "" {
		return nil, fmt.Errorf("%w: API Key, API Secret, dan Passphrase OKX wajib diisi", ErrUnsafePermissions)
	}

	tr := newTransport(opts.BaseURL, opts.HTTPClient)
	tr.setCredentials(apiKey, apiSecret, passphrase)
	defer tr.clearCredentials()

	_ = tr.syncTime(ctx)

	cfg, err := fetchAccountConfig(ctx, tr)
	if err != nil {
		return nil, fmt.Errorf("gagal memeriksa konfigurasi API Key OKX: %w", err)
	}

	hasTrade := false
	for _, raw := range strings.Split(cfg.Perm, ",") {
		p := strings.ToLower(strings.TrimSpace(raw))
		if p == "" {
			continue
		}
		if strings.Contains(p, "withdraw") || strings.Contains(p, "transfer") {
			return nil, fmt.Errorf("%w: Demi keamanan dana Anda, matikan izin Withdraw pada API Key OKX", ErrUnsafePermissions)
		}
		if p == "trade" {
			hasTrade = true
		}
	}
	if !hasTrade {
		return nil, fmt.Errorf("%w: Aktifkan izin Trade pada API Key OKX", ErrUnsafePermissions)
	}

	if !hasValidIPWhitelist(cfg.IP) {
		return nil, fmt.Errorf("%w: Aktifkan IP Whitelist ke alamat IP server kami pada API Key OKX", ErrUnsafePermissions)
	}

	if cfg.AcctLv == "1" {
		return nil, fmt.Errorf("%w: Akun OKX masih mode Simple (Spot-only). Aktifkan mode Single-currency atau Multi-currency Margin untuk trading Futures", ErrUnsafePermissions)
	}

	if !strings.EqualFold(strings.TrimSpace(cfg.PosMode), "net_mode") {
		return nil, fmt.Errorf("%w: Akun OKX Futures Anda memakai Hedge Mode (%s). Ubah ke One-Way Mode di pengaturan OKX terlebih dahulu", ErrUnsafePermissions, cfg.PosMode)
	}

	bal, eq, avail, err := fetchUSDTBalance(ctx, tr)
	if err != nil {
		return nil, fmt.Errorf("gagal mengakses saldo USDT OKX (pastikan IP server sudah di-whitelist): %w", err)
	}

	return &AuditResult{
		PositionMode:     cfg.PosMode,
		AccountLevel:     cfg.AcctLv,
		WalletBalance:    bal,
		Equity:           eq,
		AvailableBalance: avail,
	}, nil
}

func fetchAccountConfig(ctx context.Context, tr *transport) (accountConfigItem, error) {
	var data []accountConfigItem
	if err := tr.doSignedGet(ctx, "/api/v5/account/config", nil, &data); err != nil {
		return accountConfigItem{}, err
	}
	if len(data) == 0 {
		return accountConfigItem{}, fmt.Errorf("konfigurasi akun OKX kosong")
	}
	return data[0], nil
}

func hasValidIPWhitelist(ipCSV string) bool {
	valid := 0
	for _, raw := range strings.Split(ipCSV, ",") {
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
