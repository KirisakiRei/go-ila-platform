package binance

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
)

const (
	slOrderPrefix = "ila_sl_"
	tpOrderPrefix = "ila_tp_"
)

// Client adalah adapter broker.Client, broker.QuoteSource, dan broker.PositionManager
// untuk Binance USD-M Perpetual Futures (One-Way Mode).
//
// Adapter ini secara ketat hanya berinteraksi dengan endpoint market/account/order
// Futures dan tidak pernah memuat endpoint withdraw atau transfer dana.
type Client struct {
	accountID string
	tr        *transport

	mu        sync.RWMutex
	connected bool
	// tickets adalah fallback memori (normSymbol -> entryOrderID) jika user
	// sempat menghapus conditional order SL/TP secara manual sebelum restart.
	tickets map[string]string
	// maxLev menyimpan cache ringan batas leverage maksimum per simbol.
	maxLev map[string]int
}

// Option mengatur perilaku Client (dipakai terutama saat unit test).
type Option func(*Client)

// WithBaseURLs mengarahkan Client ke endpoint custom (mis. httptest.NewServer).
func WithBaseURLs(fapiBaseURL, spotBaseURL string) Option {
	return func(c *Client) {
		if strings.TrimSpace(fapiBaseURL) != "" {
			c.tr.fapiBaseURL = strings.TrimRight(strings.TrimSpace(fapiBaseURL), "/")
		}
		if strings.TrimSpace(spotBaseURL) != "" {
			c.tr.spotBaseURL = strings.TrimRight(strings.TrimSpace(spotBaseURL), "/")
		}
	}
}

// WithHTTPClient memasang HTTP client custom.
func WithHTTPClient(hc *http.Client) Option {
	return func(c *Client) {
		if hc != nil {
			c.tr.httpClient = hc
		}
	}
}

// New membuat adapter Binance USD-M Futures untuk satu akun broker.
func New(accountID string, opts ...Option) *Client {
	c := &Client{
		accountID: accountID,
		tr:        newTransport(DefaultFAPIBaseURL, DefaultSpotBaseURL, nil),
		tickets:   make(map[string]string),
		maxLev:    make(map[string]int),
	}
	for _, opt := range opts {
		if opt != nil {
			opt(c)
		}
	}
	return c
}

var (
	_ broker.Client          = (*Client)(nil)
	_ broker.QuoteSource     = (*Client)(nil)
	_ broker.PositionManager = (*Client)(nil)
)

func (c *Client) Platform() string  { return model.BrokerTypeBinanceFutures }
func (c *Client) AccountID() string { return c.accountID }

func (c *Client) Connected() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.connected
}

func (c *Client) Connect(ctx context.Context, creds broker.Credentials) error {
	apiKey := strings.TrimSpace(creds.Token)
	apiSecret := strings.TrimSpace(creds.Password)
	if apiKey == "" || apiSecret == "" {
		return fmt.Errorf("%w: API Key atau API Secret kosong", broker.ErrInvalidCredentials)
	}
	if baseURL := strings.TrimSpace(creds.Extra["base_url"]); baseURL != "" {
		c.tr.fapiBaseURL = strings.TrimRight(baseURL, "/")
	}

	c.mu.Lock()
	c.tr.setCredentials(apiKey, apiSecret)
	c.connected = false
	c.mu.Unlock()

	if err := c.tr.syncTime(ctx); err != nil {
		return fmt.Errorf("sinkronisasi waktu binance: %w", err)
	}
	if _, err := c.fetchAccount(ctx); err != nil {
		return err
	}
	var dual struct {
		DualSidePosition bool `json:"dualSidePosition"`
	}
	if err := c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodGet, "/fapi/v1/positionSide/dual", nil, &dual); err != nil {
		return fmt.Errorf("memeriksa mode posisi binance: %w", err)
	}
	if dual.DualSidePosition {
		return fmt.Errorf("%w: akun Binance Futures memakai Hedge Mode; wajib One-Way Mode", broker.ErrUnsupported)
	}

	c.mu.Lock()
	c.connected = true
	c.mu.Unlock()
	return nil
}

func (c *Client) Close() error {
	c.mu.Lock()
	c.connected = false
	c.tr.clearCredentials()
	c.tickets = make(map[string]string)
	c.mu.Unlock()
	return nil
}

func (c *Client) Account(ctx context.Context) (broker.AccountSnapshot, error) {
	if !c.Connected() {
		return broker.AccountSnapshot{}, broker.ErrNotConnected
	}
	return c.fetchAccount(ctx)
}

func (c *Client) fetchAccount(ctx context.Context) (broker.AccountSnapshot, error) {
	var resp struct {
		TotalWalletBalance string `json:"totalWalletBalance"`
		TotalMarginBalance string `json:"totalMarginBalance"`
		AvailableBalance   string `json:"availableBalance"`
	}
	if err := c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodGet, "/fapi/v2/account", nil, &resp); err != nil {
		return broker.AccountSnapshot{}, err
	}
	balance, _ := strconv.ParseFloat(resp.TotalWalletBalance, 64)
	equity, _ := strconv.ParseFloat(resp.TotalMarginBalance, 64)
	freeMargin, _ := strconv.ParseFloat(resp.AvailableBalance, 64)
	return broker.AccountSnapshot{
		Balance:    balance,
		Equity:     equity,
		FreeMargin: freeMargin,
		Currency:   "USDT",
	}, nil
}

func (c *Client) Symbol(ctx context.Context, symbol string) (broker.SymbolSpec, error) {
	norm, spec, err := getExchangeSymbolSpec(ctx, c.tr, symbol)
	if err != nil {
		return broker.SymbolSpec{}, err
	}
	if maxLev := c.symbolMaxLeverage(ctx, norm); maxLev > 0 {
		spec.MaxLeverage = maxLev
	}
	return spec, nil
}

func (c *Client) symbolMaxLeverage(ctx context.Context, normSymbol string) int {
	c.mu.RLock()
	if v, ok := c.maxLev[normSymbol]; ok {
		c.mu.RUnlock()
		return v
	}
	connected := c.connected
	c.mu.RUnlock()
	if !connected {
		return 0
	}

	params := url.Values{"symbol": {normSymbol}}
	var brackets []struct {
		Symbol   string `json:"symbol"`
		Brackets []struct {
			InitialLeverage int `json:"initialLeverage"`
		} `json:"brackets"`
	}
	if err := c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodGet, "/fapi/v1/leverageBracket", params, &brackets); err != nil {
		return 0
	}
	best := 0
	for _, b := range brackets {
		if b.Symbol != normSymbol {
			continue
		}
		for _, tier := range b.Brackets {
			if tier.InitialLeverage > best {
				best = tier.InitialLeverage
			}
		}
	}
	if best > 0 {
		c.mu.Lock()
		c.maxLev[normSymbol] = best
		c.mu.Unlock()
	}
	return best
}

func (c *Client) Quote(ctx context.Context, symbol string) (broker.Quote, error) {
	norm := NormalizeSymbol(symbol)
	if norm == "" {
		return broker.Quote{}, fmt.Errorf("%w: simbol kosong", broker.ErrUnsupported)
	}
	var resp struct {
		BidPrice string `json:"bidPrice"`
		AskPrice string `json:"askPrice"`
		Time     int64  `json:"time"`
	}
	if err := c.tr.doPublic(ctx, c.tr.fapiBaseURL, http.MethodGet, "/fapi/v1/ticker/bookTicker", url.Values{"symbol": {norm}}, &resp); err != nil {
		return broker.Quote{}, err
	}
	bid, _ := strconv.ParseFloat(resp.BidPrice, 64)
	ask, _ := strconv.ParseFloat(resp.AskPrice, 64)
	if bid <= 0 || ask <= 0 {
		return broker.Quote{}, fmt.Errorf("%w: kutipan %s tidak sah", broker.ErrUnsupported, norm)
	}
	return broker.Quote{Bid: bid, Ask: ask, At: resp.Time / 1000}, nil
}

func (c *Client) CurrentPrice(ctx context.Context, symbol string) (float64, error) {
	norm := NormalizeSymbol(symbol)
	if norm == "" {
		return 0, fmt.Errorf("%w: simbol kosong", broker.ErrUnsupported)
	}
	var resp struct {
		Price string `json:"price"`
	}
	if err := c.tr.doPublic(ctx, c.tr.fapiBaseURL, http.MethodGet, "/fapi/v1/ticker/price", url.Values{"symbol": {norm}}, &resp); err != nil {
		return 0, err
	}
	price, err := strconv.ParseFloat(resp.Price, 64)
	if err != nil || price <= 0 {
		return 0, fmt.Errorf("%w: harga %s tidak sah", broker.ErrUnsupported, norm)
	}
	return price, nil
}

type binancePositionRisk struct {
	Symbol           string `json:"symbol"`
	PositionAmt      string `json:"positionAmt"`
	EntryPrice       string `json:"entryPrice"`
	MarkPrice        string `json:"markPrice"`
	UnRealizedProfit string `json:"unRealizedProfit"`
}

type binanceOrder struct {
	OrderID       int64  `json:"orderId"`
	ClientOrderID string `json:"clientOrderId"`
	Symbol        string `json:"symbol"`
	Side          string `json:"side"`
	Type          string `json:"type"`
	Status        string `json:"status"`
	Price         string `json:"price"`
	AvgPrice      string `json:"avgPrice"`
	StopPrice     string `json:"stopPrice"`
	OrigQty       string `json:"origQty"`
	ExecutedQty   string `json:"executedQty"`
	ClosePosition bool   `json:"closePosition"`
	ReduceOnly    bool   `json:"reduceOnly"`
	UpdateTime    int64  `json:"updateTime"`
}

func (c *Client) OpenPosition(ctx context.Context, req broker.OpenRequest) (broker.OpenResult, error) {
	if !c.Connected() {
		return broker.OpenResult{}, broker.ErrNotConnected
	}

	norm, spec, err := getExchangeSymbolSpec(ctx, c.tr, req.Symbol)
	if err != nil {
		return broker.OpenResult{}, err
	}
	side := strings.ToUpper(strings.TrimSpace(req.Side))
	if side != "BUY" && side != "SELL" {
		return broker.OpenResult{}, fmt.Errorf("%w: sisi order %q tidak sah", broker.ErrUnsupported, req.Side)
	}
	qty := RoundQtyToStep(req.Lots, spec.LotStep)
	if qty <= 0 {
		return broker.OpenResult{}, fmt.Errorf("%w: kuantitas %.6f terlalu kecil", broker.ErrUnsupported, req.Lots)
	}

	// Guard One-Way Mode: tolak bila simbol sudah memiliki posisi aktif (mis. posisi manual user).
	existing, err := c.fetchPositionRisk(ctx, norm)
	if err != nil {
		return broker.OpenResult{}, fmt.Errorf("memeriksa posisi aktif %s: %w", norm, err)
	}
	if len(existing) > 0 {
		return broker.OpenResult{}, fmt.Errorf("%w: %s", broker.ErrExistingPosition, norm)
	}

	// 1. Atur Margin Mode (ISOLATED / CROSSED). Abaikan -4046 (sudah sama).
	marginType := "ISOLATED"
	if strings.EqualFold(strings.TrimSpace(req.MarginMode), model.MarginModeCross) {
		marginType = "CROSSED"
	}
	if err := c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodPost, "/fapi/v1/marginType", url.Values{
		"symbol":     {norm},
		"marginType": {marginType},
	}, nil); err != nil {
		var apiErr *APIError
		if !errors.As(err, &apiErr) || apiErr.Code != -4046 {
			return broker.OpenResult{}, fmt.Errorf("mengatur marginType %s: %w", marginType, err)
		}
	}

	// 2. Atur Leverage efektif hasil auto-clamp anti-likuidasi.
	if req.Leverage > 0 {
		if err := c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodPost, "/fapi/v1/leverage", url.Values{
			"symbol":   {norm},
			"leverage": {strconv.Itoa(req.Leverage)},
		}, nil); err != nil {
			return broker.OpenResult{}, fmt.Errorf("mengatur leverage %dx: %w", req.Leverage, err)
		}
	}

	// 3. Kirim entry order MARKET dengan ClientOrderID alfanumerik <= 31 karakter.
	rawClientID := strings.TrimSpace(req.ClientID)
	if rawClientID == "" {
		rawClientID = fmt.Sprintf("%s:%d", norm, c.tr.timestampMs())
	}
	entryClientID := broker.ShortClientOrderID("ila", rawClientID)
	var entryResp binanceOrder
	if err := c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodPost, "/fapi/v1/order", url.Values{
		"symbol":           {norm},
		"side":             {side},
		"type":             {"MARKET"},
		"quantity":         {formatByStep(qty, spec.LotStep)},
		"newClientOrderId": {entryClientID},
		"newOrderRespType": {"RESULT"},
	}, &entryResp); err != nil {
		return broker.OpenResult{}, fmt.Errorf("membuka posisi market %s: %w", norm, err)
	}

	entryOrderID := strconv.FormatInt(entryResp.OrderID, 10)
	filledQty, _ := strconv.ParseFloat(entryResp.ExecutedQty, 64)
	if filledQty <= 0 {
		filledQty = qty
	}
	execPrice, _ := strconv.ParseFloat(entryResp.AvgPrice, 64)
	if execPrice <= 0 {
		if p, pErr := c.CurrentPrice(ctx, norm); pErr == nil {
			execPrice = p
		}
	}

	closeSide := oppositeSide(side)

	// 4. Pasang SL (STOP_MARKET closePosition=true) dengan pembulatan TickSize + retry 2x.
	var appliedSL float64
	if req.StopLoss > 0 {
		roundedSL := RoundToTick(req.StopLoss, spec.TickSize)
		if slErr := c.placeConditionalWithRetry(ctx, norm, closeSide, "STOP_MARKET", roundedSL, spec.TickSize, slClientID(entryOrderID)); slErr != nil {
			// Posisi tanpa SL tidak boleh dibiarkan hidup: jalankan emergency market close.
			closeErr := c.emergencyClose(ctx, norm, closeSide, filledQty, spec.LotStep, entryOrderID)
			if closeErr != nil {
				return broker.OpenResult{}, fmt.Errorf("KRITIS: gagal memasang SL (%v) dan emergency close juga gagal (%v) untuk %s:%s", slErr, closeErr, norm, entryOrderID)
			}
			return broker.OpenResult{}, fmt.Errorf("gagal memasang SL (%v); posisi %s:%s langsung ditutup darurat", slErr, norm, entryOrderID)
		}
		appliedSL = roundedSL
	}

	// 5. Pasang TP (TAKE_PROFIT_MARKET closePosition=true) dengan pembulatan TickSize + retry 2x.
	// Bila TP gagal setelah SL berhasil terpasang, posisi tetap dilindungi SL sehingga
	// tetap dikembalikan agar Runner mencatat dan memantaunya.
	var appliedTP float64
	if req.TakeProfit > 0 {
		roundedTP := RoundToTick(req.TakeProfit, spec.TickSize)
		if tpErr := c.placeConditionalWithRetry(ctx, norm, closeSide, "TAKE_PROFIT_MARKET", roundedTP, spec.TickSize, tpClientID(entryOrderID)); tpErr == nil {
			appliedTP = roundedTP
		}
	}

	c.mu.Lock()
	c.tickets[norm] = entryOrderID
	c.mu.Unlock()

	return broker.OpenResult{
		Ticket:        formatTicket(norm, entryOrderID),
		ExecutedPrice: execPrice,
		Lots:          filledQty,
		StopLoss:      appliedSL,
		TakeProfit:    appliedTP,
	}, nil
}

func (c *Client) placeConditionalWithRetry(ctx context.Context, norm, closeSide, orderType string, stopPrice, tickSize float64, clientOrderID string) error {
	params := url.Values{
		"symbol":           {norm},
		"side":             {closeSide},
		"type":             {orderType},
		"stopPrice":        {formatByStep(stopPrice, tickSize)},
		"closePosition":    {"true"},
		"workingType":      {"MARK_PRICE"},
		"newClientOrderId": {clientOrderID},
	}
	var lastErr error
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(time.Duration(attempt) * 200 * time.Millisecond):
			}
		}
		if err := c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodPost, "/fapi/v1/order", params, nil); err != nil {
			lastErr = err
			continue
		}
		return nil
	}
	return lastErr
}

func (c *Client) emergencyClose(ctx context.Context, norm, closeSide string, qty, lotStep float64, entryOrderID string) error {
	return c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodPost, "/fapi/v1/order", url.Values{
		"symbol":           {norm},
		"side":             {closeSide},
		"type":             {"MARKET"},
		"quantity":         {formatByStep(qty, lotStep)},
		"reduceOnly":       {"true"},
		"newClientOrderId": {broker.ShortClientOrderID("ilae", norm+":"+entryOrderID)},
	}, nil)
}

func (c *Client) ListPositions(ctx context.Context) ([]broker.PositionState, error) {
	if !c.Connected() {
		return nil, broker.ErrNotConnected
	}

	risks, err := c.fetchPositionRisk(ctx, "")
	if err != nil {
		return nil, err
	}
	if len(risks) == 0 {
		return nil, nil
	}

	openOrders, err := c.fetchOpenOrders(ctx, "")
	if err != nil {
		openOrders = nil
	}

	type protMeta struct {
		entryID string
		sl      float64
		tp      float64
	}
	metaBySymbol := make(map[string]*protMeta)
	for _, ord := range openOrders {
		m := metaBySymbol[ord.Symbol]
		if m == nil {
			m = &protMeta{}
			metaBySymbol[ord.Symbol] = m
		}
		stopPrice, _ := strconv.ParseFloat(ord.StopPrice, 64)
		if id, ok := extractEntryID(ord.ClientOrderID); ok {
			m.entryID = id
		}
		switch ord.Type {
		case "STOP_MARKET", "STOP":
			if stopPrice > 0 {
				m.sl = stopPrice
			}
		case "TAKE_PROFIT_MARKET", "TAKE_PROFIT":
			if stopPrice > 0 {
				m.tp = stopPrice
			}
		}
	}

	out := make([]broker.PositionState, 0, len(risks))
	for _, r := range risks {
		amt, _ := strconv.ParseFloat(r.PositionAmt, 64)
		if amt == 0 {
			continue
		}
		side := "BUY"
		if amt < 0 {
			side = "SELL"
		}
		entryPrice, _ := strconv.ParseFloat(r.EntryPrice, 64)
		markPrice, _ := strconv.ParseFloat(r.MarkPrice, 64)
		pnl, _ := strconv.ParseFloat(r.UnRealizedProfit, 64)

		var entryID string
		var sl, tp float64
		if m := metaBySymbol[r.Symbol]; m != nil {
			entryID = m.entryID
			sl = m.sl
			tp = m.tp
		}
		if entryID == "" {
			c.mu.RLock()
			entryID = c.tickets[r.Symbol]
			c.mu.RUnlock()
		}
		if entryID == "" {
			entryID = "manual"
		} else {
			c.mu.Lock()
			c.tickets[r.Symbol] = entryID
			c.mu.Unlock()
		}

		out = append(out, broker.PositionState{
			Ticket:       formatTicket(r.Symbol, entryID),
			Symbol:       r.Symbol,
			Side:         side,
			Lots:         math.Abs(amt),
			OpenPrice:    entryPrice,
			CurrentPrice: markPrice,
			StopLoss:     sl,
			TakeProfit:   tp,
			Profit:       pnl,
		})
	}
	return out, nil
}

func (c *Client) ModifyPositionSLTP(ctx context.Context, req broker.ModifySLTPRequest) error {
	if !c.Connected() {
		return broker.ErrNotConnected
	}
	norm, entryID := parseTicket(req.Ticket, req.Symbol)
	if norm == "" {
		return fmt.Errorf("%w: simbol tiket %q tidak sah", broker.ErrUnsupported, req.Ticket)
	}
	_, spec, err := getExchangeSymbolSpec(ctx, c.tr, norm)
	if err != nil {
		return err
	}

	risks, err := c.fetchPositionRisk(ctx, norm)
	if err != nil {
		return err
	}
	if len(risks) == 0 {
		return broker.ErrPositionNotFound
	}
	amt, _ := strconv.ParseFloat(risks[0].PositionAmt, 64)
	posSide := "BUY"
	if amt < 0 {
		posSide = "SELL"
	}
	closeSide := oppositeSide(posSide)

	openOrders, err := c.fetchOpenOrders(ctx, norm)
	if err != nil {
		return err
	}

	if req.StopLoss != nil && *req.StopLoss > 0 {
		// Wajib cancel SL lama terlebih dahulu sebelum create SL baru agar tidak ditolak -4130.
		for _, ord := range openOrders {
			if (ord.Type == "STOP_MARKET" || ord.Type == "STOP") &&
				(strings.HasPrefix(ord.ClientOrderID, slOrderPrefix) || ord.ClosePosition) {
				if err := c.cancelOrder(ctx, norm, ord.OrderID); err != nil && !errors.Is(err, broker.ErrPositionNotFound) {
					return fmt.Errorf("membatalkan SL lama %d: %w", ord.OrderID, err)
				}
			}
		}
		roundedSL := RoundToTick(*req.StopLoss, spec.TickSize)
		if err := c.placeConditionalWithRetry(ctx, norm, closeSide, "STOP_MARKET", roundedSL, spec.TickSize, c.revisedClientID(slOrderPrefix, entryID)); err != nil {
			return fmt.Errorf("memasang SL baru: %w", err)
		}
	}

	if req.TakeProfit != nil && *req.TakeProfit > 0 {
		for _, ord := range openOrders {
			if (ord.Type == "TAKE_PROFIT_MARKET" || ord.Type == "TAKE_PROFIT") &&
				(strings.HasPrefix(ord.ClientOrderID, tpOrderPrefix) || ord.ClosePosition) {
				if err := c.cancelOrder(ctx, norm, ord.OrderID); err != nil && !errors.Is(err, broker.ErrPositionNotFound) {
					return fmt.Errorf("membatalkan TP lama %d: %w", ord.OrderID, err)
				}
			}
		}
		roundedTP := RoundToTick(*req.TakeProfit, spec.TickSize)
		if err := c.placeConditionalWithRetry(ctx, norm, closeSide, "TAKE_PROFIT_MARKET", roundedTP, spec.TickSize, c.revisedClientID(tpOrderPrefix, entryID)); err != nil {
			return fmt.Errorf("memasang TP baru: %w", err)
		}
	}

	return nil
}

func (c *Client) ClosePositionPartial(ctx context.Context, req broker.PartialCloseRequest) (broker.PartialCloseResult, error) {
	if !c.Connected() {
		return broker.PartialCloseResult{}, broker.ErrNotConnected
	}
	norm, _ := parseTicket(req.Ticket, req.Symbol)
	if norm == "" {
		return broker.PartialCloseResult{}, fmt.Errorf("%w: simbol tiket %q tidak sah", broker.ErrUnsupported, req.Ticket)
	}
	_, spec, err := getExchangeSymbolSpec(ctx, c.tr, norm)
	if err != nil {
		return broker.PartialCloseResult{}, err
	}

	risks, err := c.fetchPositionRisk(ctx, norm)
	if err != nil {
		return broker.PartialCloseResult{}, err
	}
	if len(risks) == 0 {
		return broker.PartialCloseResult{}, broker.ErrPositionNotFound
	}
	amt, _ := strconv.ParseFloat(risks[0].PositionAmt, 64)
	liveLots := math.Abs(amt)
	posSide := "BUY"
	if amt < 0 {
		posSide = "SELL"
	}
	closeSide := oppositeSide(posSide)

	fullClose := req.Lots <= 0 || req.Lots >= liveLots-(spec.LotStep/2)
	closeQty := liveLots
	if !fullClose {
		closeQty = RoundQtyToStep(req.Lots, spec.LotStep)
		if closeQty <= 0 {
			return broker.PartialCloseResult{}, fmt.Errorf("%w: kuantitas partial close terlalu kecil", broker.ErrUnsupported)
		}
		if closeQty >= liveLots-(spec.LotStep/2) {
			fullClose = true
			closeQty = liveLots
		}
	}

	params := url.Values{
		"symbol":           {norm},
		"side":             {closeSide},
		"type":             {"MARKET"},
		"quantity":         {formatByStep(closeQty, spec.LotStep)},
		"reduceOnly":       {"true"},
		"newOrderRespType": {"RESULT"},
	}
	if strings.TrimSpace(req.IdempotencyKey) != "" {
		params.Set("newClientOrderId", broker.ShortClientOrderID("ilac", req.IdempotencyKey))
	}

	var closeResp binanceOrder
	if err := c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodPost, "/fapi/v1/order", params, &closeResp); err != nil {
		return broker.PartialCloseResult{}, fmt.Errorf("menutup posisi %s: %w", norm, err)
	}
	closedLots, _ := strconv.ParseFloat(closeResp.ExecutedQty, 64)
	if closedLots <= 0 {
		closedLots = closeQty
	}

	// Jika posisi ditutup penuh (100%), bersihkan seluruh orphan conditional order
	// (ila_sl_* / ila_tp_*) agar tidak tersisa menggantung di bursa.
	if fullClose {
		if openOrders, listErr := c.fetchOpenOrders(ctx, norm); listErr == nil {
			for _, ord := range openOrders {
				if strings.HasPrefix(ord.ClientOrderID, slOrderPrefix) ||
					strings.HasPrefix(ord.ClientOrderID, tpOrderPrefix) ||
					ord.ClosePosition {
					_ = c.cancelOrder(ctx, norm, ord.OrderID)
				}
			}
		}
		c.mu.Lock()
		delete(c.tickets, norm)
		c.mu.Unlock()
	}

	return broker.PartialCloseResult{
		ClosedLots: closedLots,
		FullClosed: fullClose,
	}, nil
}

func (c *Client) ClosedSince(ctx context.Context, unixSeconds int64) ([]broker.ClosedPosition, error) {
	if !c.Connected() {
		return nil, broker.ErrNotConnected
	}
	startMs := unixSeconds * 1000
	if startMs < 0 {
		startMs = 0
	}

	// Langkah 1: temukan simbol yang benar-benar membukukan Realized PnL sejak startMs.
	var incomes []struct {
		Symbol string `json:"symbol"`
		Income string `json:"income"`
		Time   int64  `json:"time"`
	}
	if err := c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodGet, "/fapi/v1/income", url.Values{
		"incomeType": {"REALIZED_PNL"},
		"startTime":  {strconv.FormatInt(startMs, 10)},
		"limit":      {"1000"},
	}, &incomes); err != nil {
		return nil, fmt.Errorf("membaca income binance: %w", err)
	}
	if len(incomes) == 0 {
		return nil, nil
	}

	symbols := make([]string, 0, len(incomes))
	seenSym := make(map[string]bool)
	for _, inc := range incomes {
		if inc.Symbol != "" && !seenSym[inc.Symbol] {
			seenSym[inc.Symbol] = true
			symbols = append(symbols, inc.Symbol)
		}
	}

	// Langkah 2: per simbol, baca allOrders + userTrades untuk menyusun Ticket, CloseReason, dan net PnL setelah fee.
	var out []broker.ClosedPosition
	for _, sym := range symbols {
		closed, err := c.closedForSymbol(ctx, sym, startMs)
		if err != nil {
			return nil, err
		}
		out = append(out, closed...)
	}
	return out, nil
}

func (c *Client) closedForSymbol(ctx context.Context, sym string, startMs int64) ([]broker.ClosedPosition, error) {
	params := url.Values{
		"symbol":    {sym},
		"startTime": {strconv.FormatInt(startMs, 10)},
		"limit":     {"1000"},
	}

	var orders []binanceOrder
	if err := c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodGet, "/fapi/v1/allOrders", params, &orders); err != nil {
		return nil, fmt.Errorf("membaca allOrders %s: %w", sym, err)
	}
	orderByID := make(map[int64]binanceOrder, len(orders))
	var lastILAEntryID string
	for _, o := range orders {
		orderByID[o.OrderID] = o
		if strings.HasPrefix(o.ClientOrderID, "ila") &&
			!strings.HasPrefix(o.ClientOrderID, slOrderPrefix) &&
			!strings.HasPrefix(o.ClientOrderID, tpOrderPrefix) &&
			!strings.HasPrefix(o.ClientOrderID, "ilac") &&
			!strings.HasPrefix(o.ClientOrderID, "ilae") &&
			o.Status == "FILLED" {
			lastILAEntryID = strconv.FormatInt(o.OrderID, 10)
		}
	}

	var trades []struct {
		OrderID     int64  `json:"orderId"`
		Price       string `json:"price"`
		Qty         string `json:"qty"`
		RealizedPnl string `json:"realizedPnl"`
		Commission  string `json:"commission"`
		Time        int64  `json:"time"`
	}
	if err := c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodGet, "/fapi/v1/userTrades", params, &trades); err != nil {
		return nil, fmt.Errorf("membaca userTrades %s: %w", sym, err)
	}

	entryFeeByOrder := make(map[string]float64)
	type closeAgg struct {
		orderID     int64
		realizedPnl float64
		commission  float64
		weightedSum float64
		qtySum      float64
		closedAtMs  int64
	}
	aggByOrder := make(map[int64]*closeAgg)
	orderOrder := make([]int64, 0)

	for _, tr := range trades {
		rpnl, _ := strconv.ParseFloat(tr.RealizedPnl, 64)
		comm, _ := strconv.ParseFloat(tr.Commission, 64)
		price, _ := strconv.ParseFloat(tr.Price, 64)
		qty, _ := strconv.ParseFloat(tr.Qty, 64)

		if rpnl == 0 {
			entryFeeByOrder[strconv.FormatInt(tr.OrderID, 10)] += comm
			continue
		}
		agg, ok := aggByOrder[tr.OrderID]
		if !ok {
			agg = &closeAgg{orderID: tr.OrderID}
			aggByOrder[tr.OrderID] = agg
			orderOrder = append(orderOrder, tr.OrderID)
		}
		agg.realizedPnl += rpnl
		agg.commission += comm
		agg.weightedSum += price * qty
		agg.qtySum += qty
		if tr.Time > agg.closedAtMs {
			agg.closedAtMs = tr.Time
		}
	}

	result := make([]broker.ClosedPosition, 0, len(orderOrder))
	for _, ordID := range orderOrder {
		agg := aggByOrder[ordID]
		ord := orderByID[ordID]

		reason := broker.CloseReasonManual
		entryID := ""
		if id, ok := extractEntryID(ord.ClientOrderID); ok {
			entryID = id
		}
		switch ord.Type {
		case "TAKE_PROFIT_MARKET", "TAKE_PROFIT":
			reason = broker.CloseReasonTP
		case "STOP_MARKET", "STOP":
			reason = broker.CloseReasonSL
		default:
			if strings.HasPrefix(ord.ClientOrderID, tpOrderPrefix) {
				reason = broker.CloseReasonTP
			} else if strings.HasPrefix(ord.ClientOrderID, slOrderPrefix) {
				reason = broker.CloseReasonSL
			}
		}

		if entryID == "" {
			if lastILAEntryID != "" {
				entryID = lastILAEntryID
			} else {
				c.mu.RLock()
				entryID = c.tickets[sym]
				c.mu.RUnlock()
			}
		}
		if entryID == "" {
			entryID = strconv.FormatInt(ordID, 10)
		}

		exitPrice := 0.0
		if agg.qtySum > 0 {
			exitPrice = agg.weightedSum / agg.qtySum
		} else if p, err := strconv.ParseFloat(ord.AvgPrice, 64); err == nil {
			exitPrice = p
		}

		// Net PnL = realized PnL - commission close - commission entry (bila tersedia di window).
		netPnL := agg.realizedPnl - agg.commission - entryFeeByOrder[entryID]
		delete(entryFeeByOrder, entryID)

		result = append(result, broker.ClosedPosition{
			Ticket:    formatTicket(sym, entryID),
			ExitPrice: exitPrice,
			Profit:    netPnL,
			Reason:    reason,
			ClosedAt:  agg.closedAtMs / 1000,
		})
	}
	return result, nil
}

func (c *Client) fetchPositionRisk(ctx context.Context, normSymbol string) ([]binancePositionRisk, error) {
	params := url.Values{}
	if normSymbol != "" {
		params.Set("symbol", normSymbol)
	}
	var raw []binancePositionRisk
	if err := c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodGet, "/fapi/v2/positionRisk", params, &raw); err != nil {
		return nil, err
	}
	active := make([]binancePositionRisk, 0, len(raw))
	for _, r := range raw {
		amt, _ := strconv.ParseFloat(r.PositionAmt, 64)
		if amt != 0 {
			active = append(active, r)
		}
	}
	return active, nil
}

func (c *Client) fetchOpenOrders(ctx context.Context, normSymbol string) ([]binanceOrder, error) {
	params := url.Values{}
	if normSymbol != "" {
		params.Set("symbol", normSymbol)
	}
	var orders []binanceOrder
	if err := c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodGet, "/fapi/v1/openOrders", params, &orders); err != nil {
		return nil, err
	}
	return orders, nil
}

func (c *Client) cancelOrder(ctx context.Context, normSymbol string, orderID int64) error {
	return c.tr.doSigned(ctx, c.tr.fapiBaseURL, http.MethodDelete, "/fapi/v1/order", url.Values{
		"symbol":  {normSymbol},
		"orderId": {strconv.FormatInt(orderID, 10)},
	}, nil)
}

func slClientID(entryOrderID string) string {
	return slOrderPrefix + entryOrderID
}

func tpClientID(entryOrderID string) string {
	return tpOrderPrefix + entryOrderID
}

// revisedClientID menambahkan suffix hex pendek saat SL/TP dimodifikasi (mis. Break-Even)
// agar Binance tidak menolak dengan -4116 (ClientOrderId is duplicated) sambil tetap
// mempertahankan <entryOrderID> untuk rekonstruksi Ticket.
func (c *Client) revisedClientID(prefix, entryOrderID string) string {
	suffix := strconv.FormatInt(c.tr.timestampMs()&0xfffff, 16)
	id := prefix + entryOrderID + "_" + suffix
	if len(id) > 36 {
		id = id[:36]
	}
	return id
}

func extractEntryID(clientOrderID string) (string, bool) {
	var rest string
	switch {
	case strings.HasPrefix(clientOrderID, slOrderPrefix):
		rest = strings.TrimPrefix(clientOrderID, slOrderPrefix)
	case strings.HasPrefix(clientOrderID, tpOrderPrefix):
		rest = strings.TrimPrefix(clientOrderID, tpOrderPrefix)
	default:
		return "", false
	}
	if idx := strings.IndexByte(rest, '_'); idx >= 0 {
		rest = rest[:idx]
	}
	return rest, rest != ""
}

func formatTicket(normSymbol, entryOrderID string) string {
	return normSymbol + ":" + entryOrderID
}

func parseTicket(ticket, fallbackSymbol string) (string, string) {
	if parts := strings.SplitN(strings.TrimSpace(ticket), ":", 2); len(parts) == 2 && parts[0] != "" {
		return NormalizeSymbol(parts[0]), parts[1]
	}
	return NormalizeSymbol(fallbackSymbol), strings.TrimSpace(ticket)
}

func oppositeSide(side string) string {
	if strings.EqualFold(side, "BUY") {
		return "SELL"
	}
	return "BUY"
}
