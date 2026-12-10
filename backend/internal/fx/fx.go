// Package fx menyediakan kurs live USD ke IDR dengan cache in-memory,
// fallback otomatis, dan pagar kewajaran agar harga fiat tetap akurat.
package fx

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"sync"
	"time"
)

const (
	DefaultPrimaryURL  = "https://api.oxapay.com/v1/common/fiats"
	DefaultFallbackURL = "https://open.er-api.com/v6/latest/USD"
	DefaultTTL         = 15 * time.Minute
	DefaultMaxStale    = 24 * time.Hour
	DefaultRoundStep   = int64(500)
	MinValidIDRRate    = 10000.0
	MaxValidIDRRate    = 30000.0
)

// Quote adalah hasil kurs USD -> IDR pada satu titik waktu.
type Quote struct {
	Rate      float64   `json:"rate"`
	Source    string    `json:"source"`
	FetchedAt time.Time `json:"fetched_at"`
}

// RateProvider adalah kontrak pembaca kurs USD ke IDR.
type RateProvider interface {
	USDToIDR(ctx context.Context) (Quote, error)
}

// Client mengambil kurs USD -> IDR dari sumber utama (OxaPay) lalu jatuh ke
// cadangan (open.er-api.com) atau cache basi bila keduanya sedang terganggu.
type Client struct {
	PrimaryURL  string
	FallbackURL string
	TTL         time.Duration
	MaxStale    time.Duration
	HTTP        *http.Client
	Now         func() time.Time

	mu       sync.Mutex
	cached   Quote
	hasCache bool
}

// NewClient menyusun pembaca kurs dengan pengaturan standar.
func NewClient() *Client {
	return &Client{
		PrimaryURL:  DefaultPrimaryURL,
		FallbackURL: DefaultFallbackURL,
		TTL:         DefaultTTL,
		MaxStale:    DefaultMaxStale,
		HTTP:        &http.Client{Timeout: 8 * time.Second},
		Now:         func() time.Time { return time.Now().UTC() },
	}
}

// USDToIDR mengembalikan kurs IDR per 1 USD (dengan cache TTL 15 menit).
func (c *Client) USDToIDR(ctx context.Context) (Quote, error) {
	now := c.now()
	ttl := c.TTL
	if ttl <= 0 {
		ttl = DefaultTTL
	}
	maxStale := c.MaxStale
	if maxStale <= 0 {
		maxStale = DefaultMaxStale
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if c.hasCache && now.Sub(c.cached.FetchedAt) < ttl {
		return c.cached, nil
	}

	var errs []error
	if rate, err := c.fetchOxaPay(ctx); err == nil {
		q := Quote{Rate: rate, Source: "oxapay", FetchedAt: now}
		c.cached = q
		c.hasCache = true
		return q, nil
	} else {
		errs = append(errs, fmt.Errorf("primary oxapay: %w", err))
	}

	if rate, err := c.fetchOpenERAPI(ctx); err == nil {
		q := Quote{Rate: rate, Source: "open.er-api", FetchedAt: now}
		c.cached = q
		c.hasCache = true
		return q, nil
	} else {
		errs = append(errs, fmt.Errorf("fallback er-api: %w", err))
	}

	if c.hasCache && now.Sub(c.cached.FetchedAt) <= maxStale {
		stale := c.cached
		stale.Source = stale.Source + ":stale"
		return stale, nil
	}

	return Quote{}, fmt.Errorf("gagal mengambil kurs USD/IDR: %w", errors.Join(errs...))
}

func (c *Client) now() time.Time {
	if c.Now != nil {
		return c.Now()
	}
	return time.Now().UTC()
}

func (c *Client) httpClient() *http.Client {
	if c.HTTP != nil {
		return c.HTTP
	}
	return &http.Client{Timeout: 8 * time.Second}
}

func (c *Client) fetchOxaPay(ctx context.Context) (float64, error) {
	endpoint := c.PrimaryURL
	if endpoint == "" {
		endpoint = DefaultPrimaryURL
	}
	body, err := c.getJSON(ctx, endpoint)
	if err != nil {
		return 0, err
	}
	var parsed struct {
		Data map[string]struct {
			Price float64 `json:"price"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return 0, fmt.Errorf("parse JSON: %w", err)
	}
	idr, ok := parsed.Data["IDR"]
	if !ok || idr.Price <= 0 {
		return 0, errors.New("data IDR kosong atau nol")
	}
	rate := 1.0 / idr.Price
	if err := validateRate(rate); err != nil {
		return 0, err
	}
	return rate, nil
}

func (c *Client) fetchOpenERAPI(ctx context.Context) (float64, error) {
	endpoint := c.FallbackURL
	if endpoint == "" {
		endpoint = DefaultFallbackURL
	}
	body, err := c.getJSON(ctx, endpoint)
	if err != nil {
		return 0, err
	}
	var parsed struct {
		Rates map[string]float64 `json:"rates"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return 0, fmt.Errorf("parse JSON: %w", err)
	}
	rate := parsed.Rates["IDR"]
	if err := validateRate(rate); err != nil {
		return 0, err
	}
	return rate, nil
}

func (c *Client) getJSON(ctx context.Context, endpoint string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := c.httpClient().Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("status HTTP %d", resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 512*1024))
}

func validateRate(rate float64) error {
	if math.IsNaN(rate) || math.IsInf(rate, 0) || rate < MinValidIDRRate || rate > MaxValidIDRRate {
		return fmt.Errorf("kurs %.2f berada di luar batas wajar (%.0f-%.0f)", rate, MinValidIDRRate, MaxValidIDRRate)
	}
	return nil
}

// ConvertUSDCentsToIDR mengonversi nominal USD cents menjadi IDR bulat sesuai
// kelipatan roundStep (misal 500 -> kelipatan Rp 500 terdekat).
func ConvertUSDCentsToIDR(usdCents int64, rate float64, roundStep int64) int64 {
	if usdCents <= 0 || rate <= 0 || math.IsNaN(rate) || math.IsInf(rate, 0) {
		return 0
	}
	raw := (float64(usdCents) * rate) / 100.0
	if roundStep <= 1 {
		return int64(math.Round(raw))
	}
	step := float64(roundStep)
	rounded := int64(math.Round(raw/step)) * roundStep
	if rounded <= 0 {
		return int64(math.Ceil(raw))
	}
	return rounded
}

// StaticProvider mengembalikan kurs tetap untuk pengujian unit.
type StaticProvider struct {
	Rate   float64
	Source string
}

func (s StaticProvider) USDToIDR(_ context.Context) (Quote, error) {
	if err := validateRate(s.Rate); err != nil {
		return Quote{}, err
	}
	src := s.Source
	if src == "" {
		src = "static"
	}
	return Quote{Rate: s.Rate, Source: src, FetchedAt: time.Now().UTC()}, nil
}
