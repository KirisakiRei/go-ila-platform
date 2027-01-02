package ctraderapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/diegobernardes/ctrader"
	"github.com/diegobernardes/ctrader/openapi"
	"golang.org/x/exp/slog"
	"google.golang.org/protobuf/proto"
)

const (
	DefaultAuthURL     = "https://id.ctrader.com/my/settings/openapi/grantingaccess/"
	DefaultTokenURL    = "https://openapi.ctrader.com/apps/token"
	DefaultAccountsURL = "openapi://accounts"
)

type TokenResponse struct {
	AccessToken      string `json:"accessToken"`
	TokenType        string `json:"tokenType"`
	ExpiresIn        int    `json:"expiresIn"`
	RefreshToken     string `json:"refreshToken"`
	ErrorCode        string `json:"errorCode,omitempty"`
	ErrorDescription string `json:"errorDescription,omitempty"`
	Description      string `json:"description,omitempty"`
}

func (r TokenResponse) errorMessage() string {
	if s := strings.TrimSpace(r.ErrorDescription); s != "" {
		return s
	}
	return strings.TrimSpace(r.Description)
}

type AccountInfo struct {
	AccountID       int64  `json:"accountId"`
	TraderLogin     int64  `json:"traderLogin"`
	BrokerTitle     string `json:"brokerTitle"`
	DepositCurrency string `json:"depositCurrency"`
	Live            bool   `json:"live"`
}

type Client struct {
	httpClient   *http.Client
	clientID     string
	clientSecret string
	redirectURI  string
	authURL      string
	tokenURL     string
	accountsURL  string
}

func NewClient(clientID, clientSecret, redirectURI string) *Client {
	return &Client{
		httpClient: &http.Client{
			Timeout: 15 * time.Second,
		},
		clientID:     clientID,
		clientSecret: clientSecret,
		redirectURI:  redirectURI,
		authURL:      DefaultAuthURL,
		tokenURL:     DefaultTokenURL,
		accountsURL:  DefaultAccountsURL,
	}
}

// WithCredentials mengembalikan salinan ringan Client dengan client_id dan
// client_secret milik pengguna (BYO Open API) memakai redirect URI yang sama.
func (c *Client) WithCredentials(clientID, clientSecret string) *Client {
	copyClient := *c
	copyClient.clientID = strings.TrimSpace(clientID)
	copyClient.clientSecret = strings.TrimSpace(clientSecret)
	return &copyClient
}

// RedirectURI mengembalikan alamat callback OAuth cTrader yang aktif di server.
func (c *Client) RedirectURI() string {
	return c.redirectURI
}

// BuildAuthURL membuat tautan otorisasi OAuth cTrader Spotware.
func (c *Client) BuildAuthURL(scope string) string {
	if scope == "" {
		scope = "trading"
	}
	v := url.Values{}
	v.Set("client_id", c.clientID)
	v.Set("redirect_uri", c.redirectURI)
	v.Set("scope", scope)
	v.Set("product", "web")
	return fmt.Sprintf("%s?%s", c.authURL, v.Encode())
}

// ExchangeToken menukar authorization code menjadi access token dan refresh token.
func (c *Client) ExchangeToken(ctx context.Context, code string) (*TokenResponse, error) {
	if c.clientID == "" || c.clientSecret == "" {
		return nil, errors.New("ctrader client_id atau client_secret belum dikonfigurasi")
	}

	params := url.Values{}
	params.Set("grant_type", "authorization_code")
	params.Set("code", strings.TrimSpace(code))
	params.Set("redirect_uri", c.redirectURI)
	params.Set("client_id", c.clientID)
	params.Set("client_secret", c.clientSecret)

	reqURL := fmt.Sprintf("%s?%s", c.tokenURL, params.Encode())
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return nil, fmt.Errorf("membuat request token: %w", err)
	}

	resp, err := c.httpClient.Do(httpReq)
	if err != nil {
		// Jangan bungkus *url.Error mentah karena URL memuat client_secret.
		return nil, errors.New("gagal menghubungi server token ctrader")
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("membaca respons token: %w", err)
	}

	var tokenResp TokenResponse
	if err := json.Unmarshal(body, &tokenResp); err != nil {
		return nil, fmt.Errorf("membedah respons token (status %d): %w", resp.StatusCode, err)
	}

	if tokenResp.ErrorCode != "" {
		return nil, fmt.Errorf("ctrader token error [%s]: %s", tokenResp.ErrorCode, tokenResp.errorMessage())
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("ctrader token gagal dengan HTTP %d: %s", resp.StatusCode, string(body))
	}
	if tokenResp.AccessToken == "" {
		return nil, errors.New("ctrader token tidak memuat access_token")
	}

	return &tokenResp, nil
}

// RefreshToken memperbarui access token menggunakan refresh token.
func (c *Client) RefreshToken(ctx context.Context, refreshToken string) (*TokenResponse, error) {
	if c.clientID == "" || c.clientSecret == "" {
		return nil, errors.New("ctrader client_id atau client_secret belum dikonfigurasi")
	}

	params := url.Values{}
	params.Set("grant_type", "refresh_token")
	params.Set("refresh_token", strings.TrimSpace(refreshToken))
	params.Set("client_id", c.clientID)
	params.Set("client_secret", c.clientSecret)

	reqURL := fmt.Sprintf("%s?%s", c.tokenURL, params.Encode())
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return nil, fmt.Errorf("membuat request refresh token: %w", err)
	}

	resp, err := c.httpClient.Do(httpReq)
	if err != nil {
		return nil, errors.New("gagal menghubungi server refresh token ctrader")
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("membaca respons refresh token: %w", err)
	}

	var tokenResp TokenResponse
	if err := json.Unmarshal(body, &tokenResp); err != nil {
		return nil, fmt.Errorf("membedah respons refresh token (status %d): %w", resp.StatusCode, err)
	}

	if tokenResp.ErrorCode != "" {
		return nil, fmt.Errorf("ctrader refresh token error [%s]: %s", tokenResp.ErrorCode, tokenResp.errorMessage())
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("ctrader refresh token gagal dengan HTTP %d: %s", resp.StatusCode, string(body))
	}
	if tokenResp.AccessToken == "" {
		return nil, errors.New("ctrader refresh tidak memuat access_token baru")
	}

	return &tokenResp, nil
}

// GetAccounts mengambil seluruh daftar akun trading cTrader milik user yang diotorisasi.
func (c *Client) GetAccounts(ctx context.Context, accessToken string) ([]AccountInfo, error) {
	token := strings.TrimSpace(accessToken)
	if token == "" {
		return nil, errors.New("access_token ctrader kosong")
	}

	// Jalur HTTP dipertahankan untuk pengujian unit dengan server mock.
	if c.accountsURL != DefaultAccountsURL {
		return c.getAccountsHTTP(ctx, token)
	}

	if c.clientID == "" || c.clientSecret == "" {
		return nil, errors.New("ctrader client_id atau client_secret belum dikonfigurasi")
	}

	oaClient := &ctrader.Client{
		ApplicationClientID: c.clientID,
		ApplicationSecret:   c.clientSecret,
		Logger:              slog.New(slog.NewTextHandler(io.Discard, nil)),
		Deadline:            10 * time.Second,
		Live:                false,
		HandlerEvent:        func(proto.Message) {},
	}
	if err := oaClient.Start(); err != nil {
		return nil, fmt.Errorf("menghubungi Open API ctrader: %w", err)
	}
	defer func() { _ = oaClient.Stop() }()

	cmdCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	res, err := ctrader.Command[*openapi.ProtoOAGetAccountListByAccessTokenReq, *openapi.ProtoOAGetAccountListByAccessTokenRes](
		cmdCtx,
		oaClient,
		&openapi.ProtoOAGetAccountListByAccessTokenReq{
			AccessToken: &token,
		},
	)
	if err != nil {
		return nil, fmt.Errorf("mengambil daftar akun ctrader: %w", err)
	}

	accounts := make([]AccountInfo, 0, len(res.GetCtidTraderAccount()))
	for _, a := range res.GetCtidTraderAccount() {
		accounts = append(accounts, AccountInfo{
			AccountID:   int64(a.GetCtidTraderAccountId()),
			TraderLogin: a.GetTraderLogin(),
			BrokerTitle: a.GetBrokerTitleShort(),
			Live:        a.GetIsLive(),
		})
	}
	return accounts, nil
}

func (c *Client) getAccountsHTTP(ctx context.Context, accessToken string) ([]AccountInfo, error) {
	reqURL := fmt.Sprintf("%s?token=%s", c.accountsURL, url.QueryEscape(accessToken))
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return nil, fmt.Errorf("membuat request akun ctrader: %w", err)
	}

	resp, err := c.httpClient.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("menghubungi server akun ctrader: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("membaca respons akun ctrader: %w", err)
	}

	var errResp struct {
		ErrorCode        string `json:"errorCode"`
		ErrorDescription string `json:"errorDescription"`
	}
	if err := json.Unmarshal(body, &errResp); err == nil && errResp.ErrorCode != "" {
		return nil, fmt.Errorf("ctrader accounts error [%s]: %s", errResp.ErrorCode, errResp.ErrorDescription)
	}

	var accounts []AccountInfo
	if err := json.Unmarshal(body, &accounts); err != nil {
		return nil, fmt.Errorf("membedah daftar akun ctrader (status %d): %w", resp.StatusCode, err)
	}
	return accounts, nil
}
