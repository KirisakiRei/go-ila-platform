// Package matchtrader mengimplementasikan broker.Client untuk Match-Trader
// Trader API v1. Autentikasi memakai access token milik user, sehingga
// runner tidak perlu menyimpan password akun trading.
package matchtrader

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/broker/symmatch"
)

// BaseURLDefault adalah domain default Trader API Match-Trader.
const BaseURLDefault = "https://trader-api.match-trader.com"

// Jam cadangan bila broker tidak mengirim waktu tutup posisi.
const closedLookbackSeconds = 7 * 24 * 3600

// Client adalah satu akun Match-Trader milik user.
type Client struct {
	accountID string

	mu              sync.Mutex
	conn            *transport
	symbols         map[string]symbolInfo
	accountCurrency string
	cred            broker.Credentials
}

var _ broker.PositionManager = (*Client)(nil)

// New membuat klien untuk satu akun; sesi dibuka lewat Connect.
func New(accountID string) *Client {
	return &Client{accountID: accountID, symbols: make(map[string]symbolInfo)}
}

// Platform mengembalikan nama platform.
func (c *Client) Platform() string { return "matchtrader" }

// AccountID mengembalikan identitas akun.
func (c *Client) AccountID() string { return c.accountID }

// Connect membuka sesi memakai access token yang sudah didekripsi.
// Base URL bisa ditimpa per akun lewat Extra["base_url"].
func (c *Client) Connect(ctx context.Context, creds broker.Credentials) error {
	token := strings.TrimSpace(creds.Token)
	if token == "" {
		return fmt.Errorf("%w: %v", broker.ErrInvalidCredentials, errEmptyToken)
	}

	base := BaseURLDefault
	if v := strings.TrimSpace(creds.Extra["base_url"]); v != "" {
		base = v
	}
	base = strings.TrimRight(base, "/")

	c.mu.Lock()
	c.conn = newTransport(base, token)
	c.cred = broker.Credentials{Platform: creds.Platform, AccountID: creds.AccountID}
	c.symbols = make(map[string]symbolInfo)
	c.accountCurrency = ""
	c.mu.Unlock()

	// Verifikasi sesi sekali agar token salah langsung ketahuan.
	if _, err := c.Account(ctx); err != nil {
		c.mu.Lock()
		c.conn = nil
		c.mu.Unlock()
		return err
	}
	return nil
}

// Connected menandai sesi hidup.
func (c *Client) Connected() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.conn != nil
}

// Close membuang token dari memori.
func (c *Client) Close() error {
	c.mu.Lock()
	c.conn = nil
	c.cred = broker.Credentials{}
	c.symbols = make(map[string]symbolInfo)
	c.accountCurrency = ""
	c.mu.Unlock()
	return nil
}

func (c *Client) transport() (*transport, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.conn == nil {
		return nil, broker.ErrNotConnected
	}
	return c.conn, nil
}

// Account membaca saldo dan ekuitas akun.
func (c *Client) Account(ctx context.Context) (broker.AccountSnapshot, error) {
	t, err := c.transport()
	if err != nil {
		return broker.AccountSnapshot{}, err
	}

	var sum accountSummary
	if err := t.get(ctx, "/v1/account-summary", &sum); err != nil {
		return broker.AccountSnapshot{}, err
	}

	currency := symmatch.NormalizeCurrency(sum.Currency)
	if currency == "" {
		currency = "USD"
	}
	c.mu.Lock()
	c.accountCurrency = currency
	c.mu.Unlock()

	return broker.AccountSnapshot{
		AccountID:  c.accountID,
		Currency:   currency,
		Balance:    sum.Balance,
		Equity:     sum.Equity,
		FreeMargin: sum.FreeFunds,
	}, nil
}

// Symbol mengembalikan spesifikasi simbol dari broker, bukan tebakan.
//
// Kontrak internal runner mengharapkan ValuePerLot dalam ekuivalen USD (karena
// runner mengonversi ekuitas akun non-USD ke USD saat menghitung lot). Untuk
// simbol dengan mata uang kutipan non-USD (mis. USDJPY, EURGBP, GER40),
// ValuePerLot dikonversi dari quoteCur ke USD memakai harga pasar terkini.
func (c *Client) Symbol(ctx context.Context, symbol string) (broker.SymbolSpec, error) {
	info, err := c.symbolInfo(ctx, symbol)
	if err != nil {
		return broker.SymbolSpec{}, err
	}
	spec := toSpec(info)
	baseCur, quoteCur := resolveCurrencies(info)
	if quoteCur == "" && info.Multiplier > 0 {
		quoteCur = inferIndexQuoteCurrency(info.Symbol)
	}
	if spec.ValuePerLot > 0 && quoteCur != "" && quoteCur != "USD" && quoteCur != "USDT" && quoteCur != "USDC" {
		spec.ValuePerLot = c.convertQuoteValueToUSD(ctx, info.Symbol, spec.ValuePerLot, baseCur, quoteCur)
	}
	return spec, nil
}

func inferIndexQuoteCurrency(raw string) string {
	switch symmatch.Canonical(raw) {
	case "GER40":
		return "EUR"
	case "USTEC", "US30", "US500", "XAUUSD", "XAGUSD", "USOIL", "UKOIL":
		return "USD"
	default:
		return ""
	}
}

// Quote mengembalikan bid/ask terakhir beserta waktunya.
//
// Spread inilah yang membuat toleransi slippage menyesuaikan akun: akun dengan
// spread lebar memang melihat harga lebih jauh dari level entry, sehingga
// batasnya harus lebih longgar daripada akun spread ketat.
func (c *Client) Quote(ctx context.Context, symbol string) (broker.Quote, error) {
	t, err := c.transport()
	if err != nil {
		return broker.Quote{}, err
	}

	brokerSymbol := c.resolveCachedSymbolName(symbol)
	path := "/v1/quotes?symbol=" + url.QueryEscape(brokerSymbol)

	var out quotesResponse
	if err := t.get(ctx, path, &out); err != nil {
		return broker.Quote{}, err
	}
	if len(out.Quotes) == 0 {
		return broker.Quote{}, fmt.Errorf("%w: kutipan %s kosong", broker.ErrUnsupported, brokerSymbol)
	}

	q := out.Quotes[0]
	if q.Ask <= 0 || q.Bid <= 0 {
		return broker.Quote{}, fmt.Errorf("%w: kutipan %s tidak sah", broker.ErrUnsupported, brokerSymbol)
	}
	return broker.Quote{Bid: q.Bid, Ask: q.Ask, At: q.Timestamp}, nil
}

// CurrentPrice mengembalikan harga tengah bid/ask sebagai acuan slippage.
//
// Dipertahankan karena masih dipakai pemanggil lain; nilainya identik dengan
// Quote().Mid(). Pemanggil yang butuh spread sebaiknya memakai Quote langsung.
func (c *Client) CurrentPrice(ctx context.Context, symbol string) (float64, error) {
	q, err := c.Quote(ctx, symbol)
	if err != nil {
		return 0, err
	}
	return q.Mid(), nil
}

// OpenPosition memasang order market beserta SL/TP di server broker.
func (c *Client) OpenPosition(ctx context.Context, req broker.OpenRequest) (broker.OpenResult, error) {
	t, err := c.transport()
	if err != nil {
		return broker.OpenResult{}, err
	}
	if req.Lots <= 0 {
		return broker.OpenResult{}, fmt.Errorf("%w: lot %v", broker.ErrUnsupported, req.Lots)
	}

	info, err := c.symbolInfo(ctx, req.Symbol)
	if err != nil {
		return broker.OpenResult{}, err
	}

	// Comment sengaja dikosongkan agar order multi-user tidak membawa penanda
	// sinyal/bot yang seragam.
	body := openPositionRequest{
		Symbol:   info.Symbol,
		Side:     normalizeSide(req.Side),
		Volume:   roundToStep(req.Lots, info.VolumeStep, info.VolumePrecision),
		ClientId: clientIDOf(req),
	}

	if req.StopLoss > 0 {
		v := roundTo(req.StopLoss, info.PricePrecision)
		body.SLPrice = &v
	}
	if req.TakeProfit > 0 {
		v := roundTo(req.TakeProfit, info.PricePrecision)
		body.TPPrice = &v
	}

	var out openPositionResponse
	if err := t.postJSON(ctx, "/v1/positions", body, &out); err != nil {
		return broker.OpenResult{}, err
	}
	ticket := strings.TrimSpace(out.ID)
	if ticket == "" {
		ticket = strings.TrimSpace(out.OrderID)
	}
	if ticket == "" {
		ticket = strings.TrimSpace(out.PositionID)
	}
	if ticket == "" {
		return broker.OpenResult{}, fmt.Errorf("match-trader tidak mengembalikan id posisi")
	}

	result := broker.OpenResult{
		Ticket:        ticket,
		Lots:          body.Volume,
		StopLoss:      req.StopLoss,
		TakeProfit:    req.TakeProfit,
		ExecutedPrice: out.OpenPrice,
	}

	// Harga isi asli wajib akurat: bila kosong, tarik dari daftar posisi.
	if result.ExecutedPrice <= 0 {
		if filled, ok := c.findOpenPrice(ctx, ticket); ok {
			result.ExecutedPrice = filled
		}
	}
	return result, nil
}

// ListPositions membaca seluruh posisi yang masih hidup.
func (c *Client) ListPositions(ctx context.Context) ([]broker.PositionState, error) {
	t, err := c.transport()
	if err != nil {
		return nil, err
	}

	var out positionsResponse
	if err := t.get(ctx, "/v1/positions", &out); err != nil {
		return nil, err
	}

	list := make([]broker.PositionState, 0, len(out.Positions))
	for _, p := range out.Positions {
		list = append(list, broker.PositionState{
			Ticket:       p.ID,
			Symbol:       displaySymbol(p.Symbol, p.Alias),
			Side:         normalizeSide(p.Side),
			Lots:         p.Volume,
			OpenPrice:    p.OpenPrice,
			CurrentPrice: p.CurrentPrice,
			StopLoss:     deref(p.SLPrice),
			TakeProfit:   deref(p.TPPrice),
			Profit:       profitOf(p.Profit, p.NetProfit),
			Comment:      p.Comment,
		})
	}
	return list, nil
}

// ModifyPositionSLTP memperbarui SL/TP posisi terbuka lewat PATCH /v1/positions/{id}.
// Field yang nil tidak dikirim agar level lain di broker tetap utuh.
func (c *Client) ModifyPositionSLTP(ctx context.Context, req broker.ModifySLTPRequest) error {
	t, err := c.transport()
	if err != nil {
		return err
	}
	ticket := strings.TrimSpace(req.Ticket)
	if ticket == "" {
		return fmt.Errorf("%w: tiket posisi kosong", broker.ErrPositionNotFound)
	}

	info, err := c.symbolInfo(ctx, req.Symbol)
	if err != nil {
		return err
	}

	var body updatePositionRequest
	if req.StopLoss != nil && *req.StopLoss > 0 {
		v := roundTo(*req.StopLoss, info.PricePrecision)
		body.SLPrice = &v
	}
	if req.TakeProfit != nil && *req.TakeProfit > 0 {
		v := roundTo(*req.TakeProfit, info.PricePrecision)
		body.TPPrice = &v
	}
	if body.SLPrice == nil && body.TPPrice == nil {
		return nil
	}

	path := "/v1/positions/" + url.PathEscape(ticket)
	return t.patchJSON(ctx, path, body, nil)
}

// ClosePositionPartial menutup sebagian atau seluruh posisi lewat POST /v1/positions/{id}/close.
// Setelah partial close, sisa posisi tetap mempertahankan id yang sama.
func (c *Client) ClosePositionPartial(ctx context.Context, req broker.PartialCloseRequest) (broker.PartialCloseResult, error) {
	t, err := c.transport()
	if err != nil {
		return broker.PartialCloseResult{}, err
	}
	ticket := strings.TrimSpace(req.Ticket)
	if ticket == "" {
		return broker.PartialCloseResult{}, fmt.Errorf("%w: tiket posisi kosong", broker.ErrPositionNotFound)
	}

	var headers map[string]string
	if key := strings.TrimSpace(req.IdempotencyKey); key != "" {
		headers = map[string]string{"Idempotency-Key": key}
	}

	path := "/v1/positions/" + url.PathEscape(ticket) + "/close"
	if req.Lots <= 0 {
		if err := t.sendJSON(ctx, http.MethodPost, path, nil, nil, headers); err != nil {
			return broker.PartialCloseResult{}, err
		}
		return broker.PartialCloseResult{FullClosed: true}, nil
	}

	info, err := c.symbolInfo(ctx, req.Symbol)
	if err != nil {
		return broker.PartialCloseResult{}, err
	}

	lots := roundToStep(req.Lots, info.VolumeStep, info.VolumePrecision)
	if lots <= 0 || (info.VolumeMin > 0 && lots < info.VolumeMin) {
		return broker.PartialCloseResult{}, fmt.Errorf("%w: volume partial %.4f di bawah minimum %.4f", broker.ErrUnsupported, lots, info.VolumeMin)
	}

	body := closePositionRequest{Volume: &lots}
	if err := t.sendJSON(ctx, http.MethodPost, path, body, nil, headers); err != nil {
		return broker.PartialCloseResult{}, err
	}
	return broker.PartialCloseResult{
		ClosedLots: lots,
		FullClosed: false,
	}, nil
}

// ClosedSince membaca posisi tertutup sejak unix detik tertentu.
func (c *Client) ClosedSince(ctx context.Context, since int64) ([]broker.ClosedPosition, error) {
	t, err := c.transport()
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	from := since
	if from <= 0 {
		from = now.Unix() - closedLookbackSeconds
	}

	path := fmt.Sprintf("/v1/closed-positions?from=%d&to=%d",
		from*1000, now.UnixMilli())

	var out closedPositionsResponse
	if err := t.get(ctx, path, &out); err != nil {
		return nil, err
	}

	list := make([]broker.ClosedPosition, 0, len(out.ClosedPositions))
	for _, p := range out.ClosedPositions {
		list = append(list, broker.ClosedPosition{
			Ticket:    p.ID,
			ExitPrice: p.ClosePrice,
			Profit:    profitOf(p.Profit, p.NetProfit),
			Reason:    closeReason(p.CloseReason),
			ClosedAt:  p.CloseTime / 1000,
		})
	}
	return list, nil
}

// findOpenPrice mengambil harga isi posisi dari daftar posisi.
func (c *Client) findOpenPrice(ctx context.Context, ticket string) (float64, bool) {
	positions, err := c.ListPositions(ctx)
	if err != nil {
		return 0, false
	}
	for _, p := range positions {
		if p.Ticket == ticket && p.OpenPrice > 0 {
			return p.OpenPrice, true
		}
	}
	return 0, false
}

func (c *Client) resolveCachedSymbolName(symbol string) string {
	c.mu.Lock()
	loaded := len(c.symbols) > 0
	var matched symbolInfo
	var ok bool
	if loaded {
		matched, ok = resolveFromMap(symbol, c.symbols)
	}
	c.mu.Unlock()
	if ok && strings.TrimSpace(matched.Symbol) != "" {
		return matched.Symbol
	}
	return mapSymbol(symbol)
}

func resolveFromMap(symbol string, syms map[string]symbolInfo) (symbolInfo, bool) {
	raw := strings.ToUpper(strings.TrimSpace(symbol))
	if info, ok := syms[raw]; ok {
		return info, true
	}
	if mapped := mapSymbol(symbol); mapped != raw {
		if info, ok := syms[mapped]; ok {
			return info, true
		}
	}
	cands := make([]symmatch.Candidate, 0, len(syms))
	for _, s := range syms {
		cands = append(cands, symmatch.Candidate{
			Raw:           s.Symbol,
			Alias:         s.Alias,
			BaseCurrency:  s.BaseCurrency,
			QuoteCurrency: s.QuoteCurrency,
			Tradeable:     true,
		})
	}
	best, ok := symmatch.Resolve(symbol, cands)
	if !ok {
		return symbolInfo{}, false
	}
	info, exists := syms[strings.ToUpper(best.Raw)]
	return info, exists
}

// symbolInfo mengambil kontrak simbol secara dinamis, dengan cache per sesi.
func (c *Client) symbolInfo(ctx context.Context, symbol string) (symbolInfo, error) {
	c.mu.Lock()
	hasCache := len(c.symbols) > 0
	var cached symbolInfo
	var ok bool
	if hasCache {
		cached, ok = resolveFromMap(symbol, c.symbols)
	}
	c.mu.Unlock()
	if ok {
		return cached, nil
	}

	t, err := c.transport()
	if err != nil {
		return symbolInfo{}, err
	}

	var out symbolsResponse
	if err := t.get(ctx, "/v1/symbols", &out); err != nil {
		return symbolInfo{}, err
	}

	found := make(map[string]symbolInfo, len(out.Symbols))
	for _, s := range out.Symbols {
		found[strings.ToUpper(s.Symbol)] = s
	}

	c.mu.Lock()
	c.symbols = found
	c.mu.Unlock()

	info, ok := resolveFromMap(symbol, found)
	if !ok {
		return symbolInfo{}, fmt.Errorf("%w: simbol %s tidak tersedia", broker.ErrUnsupported, strings.ToUpper(strings.TrimSpace(symbol)))
	}
	return info, nil
}

// toSpec menerjemahkan kontrak broker ke SymbolSpec internal.
func toSpec(s symbolInfo) broker.SymbolSpec {
	return broker.SymbolSpec{
		Symbol:       displaySymbol(s.Symbol, s.Alias),
		Digits:       s.PricePrecision,
		PipSize:      s.SizeOfOnePoint,
		ValuePerLot:  valuePerLot(s),
		MinLot:       s.VolumeMin,
		MaxLot:       s.VolumeMax,
		LotStep:      s.VolumeStep,
		ContractSize: s.ContractSize,
	}
}

// valuePerLot menghitung nilai uang per 1.0 pergerakan harga untuk 1 lot.
// CFD memakai multiplier (terverifikasi: US100=20, XAUUSD=100) dan forex
// memakai contractSize dalam mata uang kutipan.
func valuePerLot(s symbolInfo) float64 {
	if s.Multiplier > 0 {
		return s.Multiplier
	}
	return s.ContractSize
}

func resolveCurrencies(s symbolInfo) (string, string) {
	base := strings.ToUpper(strings.TrimSpace(s.BaseCurrency))
	quote := strings.ToUpper(strings.TrimSpace(s.QuoteCurrency))
	if base != "" && quote != "" {
		return base, quote
	}
	clean := strings.ToUpper(strings.TrimSpace(s.Symbol))
	clean = strings.ReplaceAll(clean, "/", "")
	if idx := strings.IndexAny(clean, "._-"); idx > 0 {
		clean = clean[:idx]
	}
	if len(clean) == 6 && isLettersOnly(clean) {
		if base == "" {
			base = clean[:3]
		}
		if quote == "" {
			quote = clean[3:]
		}
	}
	return base, quote
}

func isLettersOnly(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < 'A' || s[i] > 'Z' {
			return false
		}
	}
	return len(s) > 0
}

func (c *Client) convertQuoteValueToUSD(ctx context.Context, symbol string, rawValue float64, baseCur, quoteCur string) float64 {
	rateLookup := func(pair string) float64 {
		if symmatch.StripCore(symbol) == pair {
			if r, err := c.CurrentPrice(ctx, symbol); err == nil && r > 0 {
				return r
			}
		}
		if r, err := c.CurrentPrice(ctx, pair); err == nil && r > 0 {
			return r
		}
		return 0
	}
	if factor, ok := symmatch.QuoteToAccountRate(quoteCur, "USD", rateLookup); ok && factor > 0 {
		return rawValue * factor
	}
	if baseCur == "USD" {
		if rate, err := c.CurrentPrice(ctx, symbol); err == nil && rate > 0 {
			return rawValue / rate
		}
	}
	if quoteCur == "JPY" {
		return rawValue / 100
	}
	return rawValue
}

// mapSymbol menyelaraskan nama simbol engine dengan fallback standar Match-Trader.
func mapSymbol(sym string) string {
	s := strings.ToUpper(strings.TrimSpace(sym))
	s = strings.ReplaceAll(s, "/", "")
	switch symmatch.Canonical(s) {
	case "USTEC":
		return "US100"
	case "XAUUSD":
		return "XAUUSD"
	default:
		return s
	}
}

func displaySymbol(symbol, alias string) string {
	if strings.TrimSpace(alias) != "" {
		return strings.ToUpper(alias)
	}
	return strings.ToUpper(symbol)
}

func normalizeSide(side string) string {
	if strings.EqualFold(strings.TrimSpace(side), "SELL") {
		return "SELL"
	}
	return "BUY"
}

func closeReason(raw string) broker.CloseReason {
	switch raw {
	case "CLOSE_REASON_TAKE_PROFIT":
		return broker.CloseReasonTP
	case "CLOSE_REASON_STOP_LOSS":
		return broker.CloseReasonSL
	case "CLOSE_REASON_CLOSE", "CLOSE_REASON_MANUAL":
		return broker.CloseReasonManual
	default:
		return broker.CloseReasonOther
	}
}

// profitOf lebih memilih netProfit bila broker mengirimnya.
func profitOf(gross, net float64) float64 {
	if net != 0 {
		return net
	}
	return gross
}

func deref(v *float64) float64 {
	if v == nil {
		return 0
	}
	return *v
}

func roundTo(v float64, digits int) float64 {
	pow := math.Pow10(digits)
	return math.Round(v*pow) / pow
}

// roundToStep membulatkan lot ke kelipatan volumeStep dan menghormati presisi.
func roundToStep(lots, step float64, precision int) float64 {
	if step > 0 {
		steps := math.Floor(lots/step + 1e-9)
		lots = steps * step
		if precision <= 0 && step < 1 {
			precision = int(math.Ceil(-math.Log10(step)))
		}
	}
	return roundTo(lots, precision)
}

// maxClientIDLen menjaga clientId tetap dalam batas broker.
const maxClientIDLen = 35

// clientIDOf mengubah kunci idempotensi menjadi hex 32-karakter deterministik
// agar tetap idempoten saat retry tanpa membocorkan pola sinyal bersama antar akun.
func clientIDOf(req broker.OpenRequest) string {
	id := strings.TrimSpace(req.ClientID)
	if id == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(id))
	return hex.EncodeToString(sum[:16])
}

// FormatLot membantu log tanpa membocorkan kredensial.
func FormatLot(v float64) string {
	return strconv.FormatFloat(v, 'f', -1, 64)
}

var _ broker.Client = (*Client)(nil)
