package turnstile

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const defaultVerifyURL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"

// ErrVerificationFailed menandakan tantangan Turnstile tidak valid atau kedaluwarsa.
var ErrVerificationFailed = errors.New("verifikasi keamanan gagal, silakan muat ulang dan coba lagi")

// Verifier memeriksa token Cloudflare Turnstile di sisi server.
type Verifier interface {
	Enabled() bool
	Verify(ctx context.Context, token, remoteIP string) error
}

type client struct {
	secret    string
	verifyURL string
	http      *http.Client
}

// NewVerifier membuat verifikator Turnstile. Jika secret kosong, verifikasi
// dianggap nonaktif (berguna untuk lingkungan pengembangan & pengujian lokal).
func NewVerifier(secret string) Verifier {
	return &client{
		secret:    strings.TrimSpace(secret),
		verifyURL: defaultVerifyURL,
		http:      &http.Client{Timeout: 5 * time.Second},
	}
}

// NewVerifierWithEndpoint dipakai unit test untuk mengarahkan request ke httptest server.
func NewVerifierWithEndpoint(secret, endpoint string, httpClient *http.Client) Verifier {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 5 * time.Second}
	}
	return &client{
		secret:    strings.TrimSpace(secret),
		verifyURL: endpoint,
		http:      httpClient,
	}
}

func (c *client) Enabled() bool {
	return c != nil && c.secret != ""
}

type siteVerifyResponse struct {
	Success    bool     `json:"success"`
	ErrorCodes []string `json:"error-codes"`
}

func (c *client) Verify(ctx context.Context, token, remoteIP string) error {
	if !c.Enabled() {
		return nil
	}
	tok := strings.TrimSpace(token)
	if tok == "" {
		return ErrVerificationFailed
	}

	form := url.Values{}
	form.Set("secret", c.secret)
	form.Set("response", tok)
	if ip := strings.TrimSpace(remoteIP); ip != "" {
		form.Set("remoteip", ip)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.verifyURL, strings.NewReader(form.Encode()))
	if err != nil {
		return ErrVerificationFailed
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := c.http.Do(req)
	if err != nil {
		return ErrVerificationFailed
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return ErrVerificationFailed
	}

	var body siteVerifyResponse
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return ErrVerificationFailed
	}
	if !body.Success {
		return ErrVerificationFailed
	}
	return nil
}
