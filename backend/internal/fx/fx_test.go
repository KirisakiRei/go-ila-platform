package fx

import (
	"context"
	"math"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestClientPrimaryAndCache(t *testing.T) {
	var hits atomic.Int32
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":{"IDR":{"symbol":"IDR","price":0.000054341}}}`))
	}))
	defer primary.Close()

	now := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)
	c := &Client{
		PrimaryURL:  primary.URL,
		FallbackURL: "http://127.0.0.1:1/unused",
		TTL:         15 * time.Minute,
		HTTP:        primary.Client(),
		Now:         func() time.Time { return now },
	}

	q1, err := c.USDToIDR(context.Background())
	if err != nil {
		t.Fatalf("USDToIDR pertama gagal: %v", err)
	}
	if q1.Source != "oxapay" {
		t.Fatalf("expected source oxapay, got %q", q1.Source)
	}
	if math.Abs(q1.Rate-18402.31) > 1.0 {
		t.Fatalf("unexpected rate: %.2f", q1.Rate)
	}

	// Panggilan kedua dalam TTL wajib pakai cache.
	now = now.Add(5 * time.Minute)
	q2, err := c.USDToIDR(context.Background())
	if err != nil {
		t.Fatalf("USDToIDR kedua gagal: %v", err)
	}
	if hits.Load() != 1 || q2.Rate != q1.Rate {
		t.Fatalf("cache tidak terpakai: hits=%d rate=%.2f", hits.Load(), q2.Rate)
	}
}

func TestClientFallbackAndSanityGuard(t *testing.T) {
	// Primary mengembalikan nilai anomali (0) sehingga wajib jatuh ke fallback.
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"data":{"IDR":{"symbol":"IDR","price":0}}}`))
	}))
	defer primary.Close()

	fallback := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"rates":{"IDR":18364.04}}`))
	}))
	defer fallback.Close()

	c := &Client{
		PrimaryURL:  primary.URL,
		FallbackURL: fallback.URL,
		HTTP:        primary.Client(),
	}

	q, err := c.USDToIDR(context.Background())
	if err != nil {
		t.Fatalf("fallback gagal: %v", err)
	}
	if q.Source != "open.er-api" || math.Abs(q.Rate-18364.04) > 0.01 {
		t.Fatalf("unexpected fallback quote: %+v", q)
	}
}

func TestClientStaleCacheFallback(t *testing.T) {
	var fail atomic.Bool
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if fail.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		_, _ = w.Write([]byte(`{"data":{"IDR":{"price":0.000054341}}}`))
	}))
	defer primary.Close()

	now := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)
	c := &Client{
		PrimaryURL:  primary.URL,
		FallbackURL: primary.URL,
		TTL:         10 * time.Minute,
		MaxStale:    24 * time.Hour,
		HTTP:        primary.Client(),
		Now:         func() time.Time { return now },
	}

	if _, err := c.USDToIDR(context.Background()); err != nil {
		t.Fatalf("seed cache gagal: %v", err)
	}
	fail.Store(true)
	now = now.Add(20 * time.Minute)
	q, err := c.USDToIDR(context.Background())
	if err != nil {
		t.Fatalf("stale cache seharusnya dipakai: %v", err)
	}
	if q.Source != "oxapay:stale" {
		t.Fatalf("expected stale source, got %q", q.Source)
	}
}

func TestConvertUSDCentsToIDR(t *testing.T) {
	// $3 * 18400 = 55200 -> bulat kelipatan 500 jadi 55000
	if got := ConvertUSDCentsToIDR(300, 18400, 500); got != 55000 {
		t.Fatalf("$3 expected 55000, got %d", got)
	}
	// $5 * 18400 = 92000
	if got := ConvertUSDCentsToIDR(500, 18400, 500); got != 92000 {
		t.Fatalf("$5 expected 92000, got %d", got)
	}
	// $9 * 18402.31 = 165620.79 -> bulat kelipatan 500 jadi 165500
	if got := ConvertUSDCentsToIDR(900, 18402.31, 500); got != 165500 {
		t.Fatalf("$9 expected 165500, got %d", got)
	}
	if got := ConvertUSDCentsToIDR(0, 18400, 500); got != 0 {
		t.Fatalf("$0 expected 0, got %d", got)
	}
}
