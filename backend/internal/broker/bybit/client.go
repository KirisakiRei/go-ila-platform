package bybit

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

const orderLinkPrefix = "ila"

// Client adalah adapter broker.Client, broker.QuoteSource, dan broker.PositionManager
// untuk Bybit V5 Linear Perpetual Futures (One-Way Mode).
//
// Adapter ini secara ketat hanya mengakses endpoint market/account/position/order
// dan tidak pernah memuat endpoint withdraw atau transfer dana.
type Client struct {
	accountID string
	tr        *transport

	mu          sync.RWMutex
	connected   bool
	accountType string // "UNIFIED" | "CONTRACT"
	// tickets menyimpan fallback memori (normSymbol -> entryOrderLinkID)
	// agar rekonsiliasi tetap cepat; bila kosong pasca-restart, dipulihkan dari /v5/order/history.
	tickets map[string]string
}

// Option mengatur perilaku Client (dipakai terutama saat unit test).
type Option func(*Client)

// WithBaseURL mengarahkan Client ke endpoint custom (mis. httptest.NewServer).
func WithBaseURL(baseURL string) Option {
	return func(c *Client) {
		if strings.TrimSpace(baseURL) != "" {
			c.tr.baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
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

// New membuat adapter Bybit V5 Linear Futures untuk satu akun broker.
func New(accountID string, opts ...Option) *Client {
	c := &Client{
		accountID: accountID,
		tr:        newTransport(DefaultBaseURL, nil),
		tickets:   make(map[string]string),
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

func (c *Client) Platform() string  { return model.BrokerTypeBybitFutures }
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
		c.tr.baseURL = strings.TrimRight(baseURL, "/")
	}

	c.mu.Lock()
	c.tr.setCredentials(apiKey, apiSecret)
	c.connected = false
	c.accountType = ""
	c.mu.Unlock()

	if err := c.tr.syncTime(ctx); err != nil {
		return fmt.Errorf("sinkronisasi waktu bybit: %w", err)
	}
	acctType, _, _, _, err := fetchWalletBalance(ctx, c.tr, "")
	if err != nil {
		return err
	}
	if err := checkOneWayMode(ctx, c.tr); err != nil {
		if errors.Is(err, ErrUnsafePermissions) {
			return fmt.Errorf("%w: %v", broker.ErrUnsupported, err)
		}
		return err
	}

	c.mu.Lock()
	c.accountType = acctType
	c.connected = true
	c.mu.Unlock()
	return nil
}

func (c *Client) Close() error {
	c.mu.Lock()
	c.connected = false
	c.accountType = ""
	c.tr.clearCredentials()
	c.tickets = make(map[string]string)
	c.mu.Unlock()
	return nil
}

func (c *Client) Account(ctx context.Context) (broker.AccountSnapshot, error) {
	if !c.Connected() {
		return broker.AccountSnapshot{}, broker.ErrNotConnected
	}
	c.mu.RLock()
	acctType := c.accountType
	c.mu.RUnlock()

	resolvedType, bal, eq, avail, err := fetchWalletBalance(ctx, c.tr, acctType)
	if err != nil {
		return broker.AccountSnapshot{}, err
	}
	if resolvedType != "" && resolvedType != acctType {
		c.mu.Lock()
		c.accountType = resolvedType
		c.mu.Unlock()
	}
	return broker.AccountSnapshot{
		AccountID:  c.accountID,
		Currency:   "USDT",
		Balance:    bal,
		Equity:     eq,
		FreeMargin: avail,
	}, nil
}

func fetchWalletBalance(ctx context.Context, tr *transport, preferredType string) (string, float64, float64, float64, error) {
	candidates := []string{"UNIFIED", "CONTRACT"}
	if preferredType == "CONTRACT" {
		candidates = []string{"CONTRACT", "UNIFIED"}
	} else if preferredType == "UNIFIED" {
		candidates = []string{"UNIFIED"}
	}

	var lastErr error
	for _, acctType := range candidates {
		var resp struct {
			List []struct {
				AccountType           string `json:"accountType"`
				TotalWalletBalance    string `json:"totalWalletBalance"`
				TotalEquity           string `json:"totalEquity"`
				TotalAvailableBalance string `json:"totalAvailableBalance"`
				Coin                  []struct {
					Coin                string `json:"coin"`
					WalletBalance       string `json:"walletBalance"`
					Equity              string `json:"equity"`
					AvailableToWithdraw string `json:"availableToWithdraw"`
				} `json:"coin"`
			} `json:"list"`
		}
		err := tr.doSignedGet(ctx, "/v5/account/wallet-balance", url.Values{
			"accountType": {acctType},
			"coin":        {"USDT"},
		}, &resp)
		if err != nil {
			lastErr = err
			if errors.Is(err, broker.ErrInvalidCredentials) {
				return "", 0, 0, 0, err
			}
			continue
		}
		if len(resp.List) == 0 {
			continue
		}
		entry := resp.List[0]
		bal, _ := strconv.ParseFloat(entry.TotalWalletBalance, 64)
		eq, _ := strconv.ParseFloat(entry.TotalEquity, 64)
		avail, _ := strconv.ParseFloat(entry.TotalAvailableBalance, 64)
		for _, coin := range entry.Coin {
			if !strings.EqualFold(coin.Coin, "USDT") {
				continue
			}
			if bal == 0 {
				bal, _ = strconv.ParseFloat(coin.WalletBalance, 64)
			}
			if eq == 0 {
				eq, _ = strconv.ParseFloat(coin.Equity, 64)
			}
			if avail == 0 {
				avail, _ = strconv.ParseFloat(coin.AvailableToWithdraw, 64)
			}
		}
		if eq == 0 {
			eq = bal
		}
		return acctType, bal, eq, avail, nil
	}
	if lastErr != nil {
		return "", 0, 0, 0, lastErr
	}
	return "", 0, 0, 0, fmt.Errorf("saldo akun Bybit tidak ditemukan")
}

func (c *Client) Symbol(ctx context.Context, symbol string) (broker.SymbolSpec, error) {
	_, spec, err := getInstrumentSpec(ctx, c.tr, symbol)
	if err != nil {
		return broker.SymbolSpec{}, err
	}
	return spec, nil
}

func (c *Client) Quote(ctx context.Context, symbol string) (broker.Quote, error) {
	norm := NormalizeSymbol(symbol)
	if norm == "" {
		return broker.Quote{}, fmt.Errorf("%w: simbol kosong", broker.ErrUnsupported)
	}
	var resp struct {
		List []struct {
			Symbol    string `json:"symbol"`
			Bid1Price string `json:"bid1Price"`
			Ask1Price string `json:"ask1Price"`
			LastPrice string `json:"lastPrice"`
		} `json:"list"`
	}
	err := c.tr.doPublic(ctx, http.MethodGet, "/v5/market/tickers", url.Values{
		"category": {"linear"},
		"symbol":   {norm},
	}, &resp)
	if err != nil {
		return broker.Quote{}, err
	}
	if len(resp.List) == 0 {
		return broker.Quote{}, fmt.Errorf("%w: kutipan %s tidak ditemukan", broker.ErrUnsupported, norm)
	}
	item := resp.List[0]
	bid, _ := strconv.ParseFloat(item.Bid1Price, 64)
	ask, _ := strconv.ParseFloat(item.Ask1Price, 64)
	if bid <= 0 || ask <= 0 {
		last, _ := strconv.ParseFloat(item.LastPrice, 64)
		if last <= 0 {
			return broker.Quote{}, fmt.Errorf("%w: kutipan %s tidak sah", broker.ErrUnsupported, norm)
		}
		bid, ask = last, last
	}
	return broker.Quote{Bid: bid, Ask: ask, At: c.tr.now().Unix()}, nil
}

func (c *Client) CurrentPrice(ctx context.Context, symbol string) (float64, error) {
	q, err := c.Quote(ctx, symbol)
	if err != nil {
		return 0, err
	}
	return q.Mid(), nil
}

type bybitPosition struct {
	Symbol        string `json:"symbol"`
	Side          string `json:"side"` // "Buy" | "Sell" | ""
	Size          string `json:"size"`
	AvgPrice      string `json:"avgPrice"`
	MarkPrice     string `json:"markPrice"`
	StopLoss      string `json:"stopLoss"`
	TakeProfit    string `json:"takeProfit"`
	UnrealisedPnl string `json:"unrealisedPnl"`
	PositionIdx   int    `json:"positionIdx"`
}

type bybitOrderHistory struct {
	OrderID       string `json:"orderId"`
	OrderLinkID   string `json:"orderLinkId"`
	Symbol        string `json:"symbol"`
	Side          string `json:"side"`
	OrderType     string `json:"orderType"`
	StopOrderType string `json:"stopOrderType"`
	CreateType    string `json:"createType"`
	OrderStatus   string `json:"orderStatus"`
	AvgPrice      string `json:"avgPrice"`
	CumExecQty    string `json:"cumExecQty"`
	ReduceOnly    bool   `json:"reduceOnly"`
	CreatedTime   string `json:"createdTime"`
	UpdatedTime   string `json:"updatedTime"`
}

func (c *Client) OpenPosition(ctx context.Context, req broker.OpenRequest) (broker.OpenResult, error) {
	if !c.Connected() {
		return broker.OpenResult{}, broker.ErrNotConnected
	}
	norm, spec, err := getInstrumentSpec(ctx, c.tr, req.Symbol)
	if err != nil {
		return broker.OpenResult{}, err
	}
	sideUpper := strings.ToUpper(strings.TrimSpace(req.Side))
	if sideUpper != "BUY" && sideUpper != "SELL" {
		return broker.OpenResult{}, fmt.Errorf("%w: sisi order %q tidak sah", broker.ErrUnsupported, req.Side)
	}
	qty := RoundQtyToStep(req.Lots, spec.LotStep)
	if qty <= 0 {
		return broker.OpenResult{}, fmt.Errorf("%w: kuantitas %.6f terlalu kecil", broker.ErrUnsupported, req.Lots)
	}

	// Guard One-Way Mode: tolak bila simbol sudah memiliki posisi aktif (mis. posisi manual user).
	existing, err := c.fetchPositions(ctx, norm)
	if err != nil {
		return broker.OpenResult{}, fmt.Errorf("memeriksa posisi aktif %s: %w", norm, err)
	}
	if len(existing) > 0 {
		return broker.OpenResult{}, fmt.Errorf("%w: %s", broker.ErrExistingPosition, norm)
	}

	// 1. Atur Margin Mode (isolated / cross).
	if err := c.applyMarginMode(ctx, norm, req.MarginMode, req.Leverage); err != nil {
		return broker.OpenResult{}, err
	}

	// 2. Atur Leverage efektif hasil auto-clamp anti-likuidasi. Abaikan 110043 (sudah sama).
	if req.Leverage > 0 {
		levStr := strconv.Itoa(req.Leverage)
		err := c.tr.doSignedPost(ctx, "/v5/position/set-leverage", map[string]any{
			"category":     "linear",
			"symbol":       norm,
			"buyLeverage":  levStr,
			"sellLeverage": levStr,
		}, nil)
		if err != nil {
			var apiErr *APIError
			if !errors.As(err, &apiErr) || apiErr.RetCode != 110043 {
				return broker.OpenResult{}, fmt.Errorf("mengatur leverage %dx: %w", req.Leverage, err)
			}
		}
	}

	// 3. Kirim Market Order dengan SL & TP native sekaligus (atomik di server Bybit).
	rawClientID := strings.TrimSpace(req.ClientID)
	if rawClientID == "" {
		rawClientID = fmt.Sprintf("%s-%d", norm, c.tr.now().UnixNano())
	}
	orderLinkID := broker.ShortClientOrderID(orderLinkPrefix, rawClientID)

	roundedSL := RoundToTick(req.StopLoss, spec.TickSize)
	roundedTP := RoundToTick(req.TakeProfit, spec.TickSize)

	orderBody := map[string]any{
		"category":    "linear",
		"symbol":      norm,
		"side":        toBybitSide(sideUpper),
		"orderType":   "Market",
		"qty":         formatByStep(qty, spec.LotStep),
		"positionIdx": 0,
		"orderLinkId": orderLinkID,
	}
	if roundedSL > 0 || roundedTP > 0 {
		orderBody["tpslMode"] = "Full"
		if roundedSL > 0 {
			orderBody["stopLoss"] = formatByStep(roundedSL, spec.TickSize)
			orderBody["slTriggerBy"] = "MarkPrice"
		}
		if roundedTP > 0 {
			orderBody["takeProfit"] = formatByStep(roundedTP, spec.TickSize)
			orderBody["tpTriggerBy"] = "MarkPrice"
		}
	}

	var createResp struct {
		OrderID     string `json:"orderId"`
		OrderLinkID string `json:"orderLinkId"`
	}
	if err := c.tr.doSignedPost(ctx, "/v5/order/create", orderBody, &createResp); err != nil {
		return broker.OpenResult{}, fmt.Errorf("membuka posisi market %s: %w", norm, err)
	}
	if strings.TrimSpace(createResp.OrderLinkID) != "" {
		orderLinkID = strings.TrimSpace(createResp.OrderLinkID)
	}

	execPrice, execQty := c.resolveFill(ctx, norm, createResp.OrderID, qty)
	if execPrice <= 0 {
		if p, pErr := c.CurrentPrice(ctx, norm); pErr == nil {
			execPrice = p
		}
	}

	c.mu.Lock()
	c.tickets[norm] = orderLinkID
	c.mu.Unlock()

	return broker.OpenResult{
		Ticket:        formatTicket(norm, orderLinkID),
		ExecutedPrice: execPrice,
		Lots:          execQty,
		StopLoss:      roundedSL,
		TakeProfit:    roundedTP,
	}, nil
}

func (c *Client) applyMarginMode(ctx context.Context, norm, marginMode string, leverage int) error {
	isCross := strings.EqualFold(strings.TrimSpace(marginMode), model.MarginModeCross)
	c.mu.RLock()
	acctType := c.accountType
	c.mu.RUnlock()

	if acctType == "UNIFIED" {
		target := "ISOLATED_MARGIN"
		if isCross {
			target = "REGULAR_MARGIN"
		}
		var resp struct {
			Reasons []struct {
				ReasonCode string `json:"reasonCode"`
				ReasonMsg  string `json:"reasonMsg"`
			} `json:"reasons"`
		}
		err := c.tr.doSignedPost(ctx, "/v5/account/set-margin-mode", map[string]any{
			"setMarginMode": target,
		}, &resp)
		if err != nil {
			var apiErr *APIError
			// 34040 / 110026: sudah pada mode yang sama.
			if errors.As(err, &apiErr) && (apiErr.RetCode == 34040 || apiErr.RetCode == 110026) {
				return nil
			}
			return fmt.Errorf("mengatur margin mode %s: %w", target, err)
		}
		if len(resp.Reasons) > 0 {
			r := resp.Reasons[0]
			if r.ReasonCode != "" && r.ReasonCode != "0" {
				return fmt.Errorf("bybit menolak perubahan margin mode %s (%s): %s", target, r.ReasonCode, r.ReasonMsg)
			}
		}
		return nil
	}

	// Akun CONTRACT klasik: per-simbol switch-isolated.
	tradeMode := 1 // 1 = isolated
	if isCross {
		tradeMode = 0
	}
	levStr := strconv.Itoa(max(leverage, model.DefaultCryptoLeverage))
	err := c.tr.doSignedPost(ctx, "/v5/position/switch-isolated", map[string]any{
		"category":     "linear",
		"symbol":       norm,
		"tradeMode":    tradeMode,
		"buyLeverage":  levStr,
		"sellLeverage": levStr,
	}, nil)
	if err != nil {
		var apiErr *APIError
		if errors.As(err, &apiErr) && (apiErr.RetCode == 110026 || apiErr.RetCode == 100028) {
			return nil
		}
		return fmt.Errorf("mengatur switch-isolated %s: %w", norm, err)
	}
	return nil
}

func (c *Client) resolveFill(ctx context.Context, norm, orderID string, fallbackQty float64) (float64, float64) {
	if strings.TrimSpace(orderID) != "" {
		var resp struct {
			List []bybitOrderHistory `json:"list"`
		}
		if err := c.tr.doSignedGet(ctx, "/v5/order/realtime", url.Values{
			"category": {"linear"},
			"symbol":   {norm},
			"orderId":  {orderID},
		}, &resp); err == nil && len(resp.List) > 0 {
			avg, _ := strconv.ParseFloat(resp.List[0].AvgPrice, 64)
			filled, _ := strconv.ParseFloat(resp.List[0].CumExecQty, 64)
			if filled <= 0 {
				filled = fallbackQty
			}
			if avg > 0 {
				return avg, filled
			}
		}
	}
	if positions, err := c.fetchPositions(ctx, norm); err == nil && len(positions) > 0 {
		avg, _ := strconv.ParseFloat(positions[0].AvgPrice, 64)
		sz, _ := strconv.ParseFloat(positions[0].Size, 64)
		if sz <= 0 {
			sz = fallbackQty
		}
		return avg, sz
	}
	return 0, fallbackQty
}

func (c *Client) ListPositions(ctx context.Context) ([]broker.PositionState, error) {
	if !c.Connected() {
		return nil, broker.ErrNotConnected
	}
	positions, err := c.fetchPositions(ctx, "")
	if err != nil {
		return nil, err
	}
	if len(positions) == 0 {
		return nil, nil
	}

	out := make([]broker.PositionState, 0, len(positions))
	for _, p := range positions {
		sz, _ := strconv.ParseFloat(p.Size, 64)
		if sz <= 0 {
			continue
		}
		side := fromBybitSide(p.Side)
		entryPrice, _ := strconv.ParseFloat(p.AvgPrice, 64)
		markPrice, _ := strconv.ParseFloat(p.MarkPrice, 64)
		sl, _ := strconv.ParseFloat(p.StopLoss, 64)
		tp, _ := strconv.ParseFloat(p.TakeProfit, 64)
		pnl, _ := strconv.ParseFloat(p.UnrealisedPnl, 64)

		c.mu.RLock()
		entryID := c.tickets[p.Symbol]
		c.mu.RUnlock()

		// Tahan restart: bila memori kosong, pulihkan orderLinkId entry dari /v5/order/history.
		if entryID == "" {
			if recovered := c.recoverLatestEntryID(ctx, p.Symbol, 0); recovered != "" {
				entryID = recovered
				c.mu.Lock()
				c.tickets[p.Symbol] = entryID
				c.mu.Unlock()
			} else {
				entryID = "manual"
			}
		}

		out = append(out, broker.PositionState{
			Ticket:       formatTicket(p.Symbol, entryID),
			Symbol:       p.Symbol,
			Side:         side,
			Lots:         sz,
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
	norm, _ := parseTicket(req.Ticket, req.Symbol)
	if norm == "" {
		return fmt.Errorf("%w: simbol tiket %q tidak sah", broker.ErrUnsupported, req.Ticket)
	}
	_, spec, err := getInstrumentSpec(ctx, c.tr, norm)
	if err != nil {
		return err
	}
	positions, err := c.fetchPositions(ctx, norm)
	if err != nil {
		return err
	}
	if len(positions) == 0 {
		return broker.ErrPositionNotFound
	}

	body := map[string]any{
		"category":    "linear",
		"symbol":      norm,
		"positionIdx": 0,
		"tpslMode":    "Full",
	}
	changed := false
	if req.StopLoss != nil && *req.StopLoss > 0 {
		body["stopLoss"] = formatByStep(RoundToTick(*req.StopLoss, spec.TickSize), spec.TickSize)
		body["slTriggerBy"] = "MarkPrice"
		changed = true
	}
	if req.TakeProfit != nil && *req.TakeProfit > 0 {
		body["takeProfit"] = formatByStep(RoundToTick(*req.TakeProfit, spec.TickSize), spec.TickSize)
		body["tpTriggerBy"] = "MarkPrice"
		changed = true
	}
	if !changed {
		return nil
	}

	if err := c.tr.doSignedPost(ctx, "/v5/position/trading-stop", body, nil); err != nil {
		var apiErr *APIError
		// 34040: tidak berubah (level SL/TP sudah persis sama).
		if errors.As(err, &apiErr) && apiErr.RetCode == 34040 {
			return nil
		}
		return fmt.Errorf("mengubah SL/TP %s: %w", norm, err)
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
	_, spec, err := getInstrumentSpec(ctx, c.tr, norm)
	if err != nil {
		return broker.PartialCloseResult{}, err
	}
	positions, err := c.fetchPositions(ctx, norm)
	if err != nil {
		return broker.PartialCloseResult{}, err
	}
	if len(positions) == 0 {
		return broker.PartialCloseResult{}, broker.ErrPositionNotFound
	}
	pos := positions[0]
	posSize, _ := strconv.ParseFloat(pos.Size, 64)
	if posSize <= 0 {
		return broker.PartialCloseResult{}, broker.ErrPositionNotFound
	}

	closeQty := posSize
	fullClose := true
	if req.Lots > 0 {
		rounded := RoundQtyToStep(req.Lots, spec.LotStep)
		if rounded <= 0 {
			return broker.PartialCloseResult{}, fmt.Errorf("%w: kuantitas partial close terlalu kecil", broker.ErrUnsupported)
		}
		if rounded < posSize-spec.LotStep/2 {
			closeQty = rounded
			fullClose = false
		}
	}

	closeSide := oppositeBybitSide(pos.Side)
	rawKey := strings.TrimSpace(req.IdempotencyKey)
	if rawKey == "" {
		rawKey = fmt.Sprintf("%s-%d", req.Ticket, c.tr.now().UnixNano())
	}

	var closeResp struct {
		OrderID string `json:"orderId"`
	}
	err = c.tr.doSignedPost(ctx, "/v5/order/create", map[string]any{
		"category":    "linear",
		"symbol":      norm,
		"side":        closeSide,
		"orderType":   "Market",
		"qty":         formatByStep(closeQty, spec.LotStep),
		"reduceOnly":  true,
		"positionIdx": 0,
		"orderLinkId": broker.ShortClientOrderID("ilac", rawKey),
	}, &closeResp)
	if err != nil {
		return broker.PartialCloseResult{}, fmt.Errorf("menutup posisi %s: %w", norm, err)
	}

	if fullClose {
		c.mu.Lock()
		delete(c.tickets, norm)
		c.mu.Unlock()
	}

	return broker.PartialCloseResult{
		ClosedLots: closeQty,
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
	nowMs := c.tr.now().UnixMilli()
	// Bybit V5 /v5/position/closed-pnl membatasi jendela maksimal 7 hari per query (retCode 10001).
	const maxWindowMs = int64(6 * 24 * time.Hour / time.Millisecond)
	queryStartMs := startMs
	if queryStartMs == 0 || nowMs-queryStartMs > maxWindowMs {
		queryStartMs = nowMs - maxWindowMs
	}

	var resp struct {
		List []struct {
			Symbol       string `json:"symbol"`
			OrderID      string `json:"orderId"`
			Side         string `json:"side"`
			Qty          string `json:"qty"`
			AvgExitPrice string `json:"avgExitPrice"`
			ClosedPnl    string `json:"closedPnl"`
			UpdatedTime  string `json:"updatedTime"`
			CreatedTime  string `json:"createdTime"`
			ExecType     string `json:"execType"`
			OrderType    string `json:"orderType"`
		} `json:"list"`
	}
	err := c.tr.doSignedGet(ctx, "/v5/position/closed-pnl", url.Values{
		"category":  {"linear"},
		"startTime": {strconv.FormatInt(queryStartMs, 10)},
		"endTime":   {strconv.FormatInt(nowMs, 10)},
		"limit":     {"100"},
	}, &resp)
	if err != nil {
		return nil, fmt.Errorf("membaca closed-pnl bybit: %w", err)
	}
	if len(resp.List) == 0 {
		return nil, nil
	}

	ordersBySymbol := make(map[string][]bybitOrderHistory)
	out := make([]broker.ClosedPosition, 0, len(resp.List))

	for _, item := range resp.List {
		norm := item.Symbol
		updatedMs, _ := strconv.ParseInt(item.UpdatedTime, 10, 64)
		if updatedMs == 0 {
			updatedMs, _ = strconv.ParseInt(item.CreatedTime, 10, 64)
		}
		if updatedMs < startMs {
			continue
		}

		orders, ok := ordersBySymbol[norm]
		if !ok {
			orders, _ = c.fetchOrderHistory(ctx, norm, 50)
			ordersBySymbol[norm] = orders
		}

		entryID := matchEntryIDFromOrders(orders, updatedMs)
		if entryID == "" {
			c.mu.RLock()
			entryID = c.tickets[norm]
			c.mu.RUnlock()
		}
		if entryID == "" {
			entryID = item.OrderID
		}

		reason := classifyCloseReason(orders, item.OrderID, item.ExecType)
		exitPx, _ := strconv.ParseFloat(item.AvgExitPrice, 64)
		// Bybit V5 closedPnl sudah bersih setelah biaya buka, biaya tutup, dan funding fee.
		netPnl, _ := strconv.ParseFloat(item.ClosedPnl, 64)

		out = append(out, broker.ClosedPosition{
			Ticket:    formatTicket(norm, entryID),
			ExitPrice: exitPx,
			Profit:    math.Round(netPnl*1e8) / 1e8,
			Reason:    reason,
			ClosedAt:  updatedMs / 1000,
		})
	}
	return out, nil
}

func (c *Client) fetchPositions(ctx context.Context, normSymbol string) ([]bybitPosition, error) {
	params := url.Values{"category": {"linear"}}
	if normSymbol != "" {
		params.Set("symbol", normSymbol)
	} else {
		params.Set("settleCoin", "USDT")
	}
	var resp struct {
		List []bybitPosition `json:"list"`
	}
	if err := c.tr.doSignedGet(ctx, "/v5/position/list", params, &resp); err != nil {
		return nil, err
	}
	active := make([]bybitPosition, 0, len(resp.List))
	for _, p := range resp.List {
		sz, _ := strconv.ParseFloat(p.Size, 64)
		if sz > 0 {
			active = append(active, p)
		}
	}
	return active, nil
}

func (c *Client) fetchOrderHistory(ctx context.Context, normSymbol string, limit int) ([]bybitOrderHistory, error) {
	var resp struct {
		List []bybitOrderHistory `json:"list"`
	}
	err := c.tr.doSignedGet(ctx, "/v5/order/history", url.Values{
		"category": {"linear"},
		"symbol":   {normSymbol},
		"limit":    {strconv.Itoa(limit)},
	}, &resp)
	if err != nil {
		return nil, err
	}
	return resp.List, nil
}

func (c *Client) recoverLatestEntryID(ctx context.Context, normSymbol string, beforeMs int64) string {
	orders, err := c.fetchOrderHistory(ctx, normSymbol, 30)
	if err != nil {
		return ""
	}
	return matchEntryIDFromOrders(orders, beforeMs)
}

func matchEntryIDFromOrders(orders []bybitOrderHistory, beforeMs int64) string {
	var bestID string
	var bestTime int64 = -1
	for _, ord := range orders {
		if ord.ReduceOnly {
			continue
		}
		if !strings.HasPrefix(ord.OrderLinkID, orderLinkPrefix) || strings.HasPrefix(ord.OrderLinkID, "ilac") {
			continue
		}
		status := strings.ToLower(ord.OrderStatus)
		if status != "" && status != "filled" && status != "partiallyfilled" && status != "partiallyfilledcanceled" {
			continue
		}
		ts, _ := strconv.ParseInt(ord.CreatedTime, 10, 64)
		if beforeMs > 0 && ts > beforeMs+5000 {
			continue
		}
		if ts >= bestTime {
			bestTime = ts
			bestID = ord.OrderLinkID
		}
	}
	return bestID
}

func classifyCloseReason(orders []bybitOrderHistory, closeOrderID, execType string) broker.CloseReason {
	for _, ord := range orders {
		if ord.OrderID != closeOrderID {
			continue
		}
		switch strings.ToLower(strings.TrimSpace(ord.StopOrderType)) {
		case "takeprofit", "partialtakeprofit":
			return broker.CloseReasonTP
		case "stoploss", "partialstoploss", "trailingstop":
			return broker.CloseReasonSL
		}
		if strings.EqualFold(ord.CreateType, "CreateByClosing") || strings.EqualFold(ord.CreateType, "CreateByUser") {
			return broker.CloseReasonManual
		}
	}
	if strings.EqualFold(execType, "Trade") {
		return broker.CloseReasonManual
	}
	return broker.CloseReasonOther
}

func toBybitSide(side string) string {
	if strings.EqualFold(side, "SELL") {
		return "Sell"
	}
	return "Buy"
}

func fromBybitSide(side string) string {
	if strings.EqualFold(side, "Sell") {
		return "SELL"
	}
	return "BUY"
}

func oppositeBybitSide(side string) string {
	if strings.EqualFold(side, "Buy") || strings.EqualFold(side, "BUY") {
		return "Sell"
	}
	return "Buy"
}

func formatTicket(normSymbol, entryID string) string {
	return normSymbol + ":" + entryID
}

func parseTicket(ticket, fallbackSymbol string) (string, string) {
	if parts := strings.SplitN(strings.TrimSpace(ticket), ":", 2); len(parts) == 2 {
		return NormalizeSymbol(parts[0]), strings.TrimSpace(parts[1])
	}
	return NormalizeSymbol(fallbackSymbol), strings.TrimSpace(ticket)
}
