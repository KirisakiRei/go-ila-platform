package okx

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
)

const (
	entryClOrdPrefix = "ila"
	closeClOrdPrefix = "ilac"
)

// Client adalah adapter broker.Client, broker.QuoteSource, dan broker.PositionManager
// untuk OKX V5 USDT-M Perpetual SWAP (One-Way Mode / net_mode).
//
// Seluruh konversi satuan kontrak OKX (ctVal) <-> koin dilakukan transparan di adapter
// ini sehingga Runner tetap bekerja dalam satuan koin (ValuePerLot = 1).
// Adapter ini tidak pernah memuat endpoint withdraw atau transfer dana.
type Client struct {
	accountID string
	tr        *transport

	mu        sync.RWMutex
	connected bool
	// tickets menyimpan fallback memori (instId -> entryClOrdId) agar cepat;
	// bila kosong pasca-restart, dipulihkan dari /api/v5/trade/orders-history.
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

// New membuat adapter OKX V5 USDT-M SWAP untuk satu akun broker.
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

func (c *Client) Platform() string  { return model.BrokerTypeOKXFutures }
func (c *Client) AccountID() string { return c.accountID }

func (c *Client) Connected() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.connected
}

func (c *Client) Connect(ctx context.Context, creds broker.Credentials) error {
	apiKey := strings.TrimSpace(creds.Token)
	apiSecret := strings.TrimSpace(creds.Password)
	passphrase := strings.TrimSpace(creds.Extra["passphrase"])
	if apiKey == "" || apiSecret == "" || passphrase == "" {
		return fmt.Errorf("%w: API Key, API Secret, atau Passphrase OKX kosong", broker.ErrInvalidCredentials)
	}
	if baseURL := strings.TrimSpace(creds.Extra["base_url"]); baseURL != "" {
		c.tr.baseURL = strings.TrimRight(baseURL, "/")
	}

	c.mu.Lock()
	c.tr.setCredentials(apiKey, apiSecret, passphrase)
	c.connected = false
	c.mu.Unlock()

	if err := c.tr.syncTime(ctx); err != nil {
		return fmt.Errorf("sinkronisasi waktu okx: %w", err)
	}
	cfg, err := fetchAccountConfig(ctx, c.tr)
	if err != nil {
		return err
	}
	if cfg.AcctLv == "1" {
		return fmt.Errorf("%w: akun OKX mode Simple (Spot-only) tidak mendukung Futures SWAP", broker.ErrUnsupported)
	}
	if !strings.EqualFold(strings.TrimSpace(cfg.PosMode), "net_mode") {
		return fmt.Errorf("%w: akun OKX memakai Hedge Mode; wajib One-Way Mode (net_mode)", broker.ErrUnsupported)
	}
	if _, _, _, err := fetchUSDTBalance(ctx, c.tr); err != nil {
		return err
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
	bal, eq, avail, err := fetchUSDTBalance(ctx, c.tr)
	if err != nil {
		return broker.AccountSnapshot{}, err
	}
	return broker.AccountSnapshot{
		AccountID:  c.accountID,
		Currency:   "USDT",
		Balance:    bal,
		Equity:     eq,
		FreeMargin: avail,
	}, nil
}

func fetchUSDTBalance(ctx context.Context, tr *transport) (float64, float64, float64, error) {
	var data []struct {
		TotalEq string `json:"totalEq"`
		Details []struct {
			Ccy      string `json:"ccy"`
			CashBal  string `json:"cashBal"`
			Eq       string `json:"eq"`
			AvailBal string `json:"availBal"`
			AvailEq  string `json:"availEq"`
		} `json:"details"`
	}
	err := tr.doSignedGet(ctx, "/api/v5/account/balance", url.Values{"ccy": {"USDT"}}, &data)
	if err != nil {
		return 0, 0, 0, err
	}
	if len(data) == 0 {
		return 0, 0, 0, nil
	}
	var bal, eq, avail float64
	for _, d := range data[0].Details {
		if !strings.EqualFold(d.Ccy, "USDT") {
			continue
		}
		bal, _ = strconv.ParseFloat(d.CashBal, 64)
		eq, _ = strconv.ParseFloat(d.Eq, 64)
		avail, _ = strconv.ParseFloat(d.AvailBal, 64)
		if avail == 0 {
			avail, _ = strconv.ParseFloat(d.AvailEq, 64)
		}
	}
	if eq == 0 {
		eq, _ = strconv.ParseFloat(data[0].TotalEq, 64)
	}
	if bal == 0 {
		bal = eq
	}
	return bal, eq, avail, nil
}

func (c *Client) Symbol(ctx context.Context, symbol string) (broker.SymbolSpec, error) {
	_, info, err := getInstrument(ctx, c.tr, symbol)
	if err != nil {
		return broker.SymbolSpec{}, err
	}
	return info.spec, nil
}

func (c *Client) Quote(ctx context.Context, symbol string) (broker.Quote, error) {
	norm := NormalizeSymbol(symbol)
	if norm == "" {
		return broker.Quote{}, fmt.Errorf("%w: simbol kosong", broker.ErrUnsupported)
	}
	var data []struct {
		InstID string `json:"instId"`
		BidPx  string `json:"bidPx"`
		AskPx  string `json:"askPx"`
		Last   string `json:"last"`
		TS     string `json:"ts"`
	}
	err := c.tr.doPublic(ctx, http.MethodGet, "/api/v5/market/ticker", url.Values{
		"instId": {norm},
	}, &data)
	if err != nil {
		return broker.Quote{}, err
	}
	if len(data) == 0 {
		return broker.Quote{}, fmt.Errorf("%w: kutipan %s tidak ditemukan", broker.ErrUnsupported, norm)
	}
	bid, _ := strconv.ParseFloat(data[0].BidPx, 64)
	ask, _ := strconv.ParseFloat(data[0].AskPx, 64)
	if bid <= 0 || ask <= 0 {
		last, _ := strconv.ParseFloat(data[0].Last, 64)
		if last <= 0 {
			return broker.Quote{}, fmt.Errorf("%w: kutipan %s tidak sah", broker.ErrUnsupported, norm)
		}
		bid, ask = last, last
	}
	tsMs, _ := strconv.ParseInt(data[0].TS, 10, 64)
	return broker.Quote{Bid: bid, Ask: ask, At: tsMs / 1000}, nil
}

func (c *Client) CurrentPrice(ctx context.Context, symbol string) (float64, error) {
	q, err := c.Quote(ctx, symbol)
	if err != nil {
		return 0, err
	}
	return q.Mid(), nil
}

type okxPosition struct {
	InstID  string `json:"instId"`
	MgnMode string `json:"mgnMode"` // "isolated" | "cross"
	PosSide string `json:"posSide"` // "net"
	Pos     string `json:"pos"`     // positif = long, negatif = short (dalam KONTRAK)
	AvgPx   string `json:"avgPx"`
	MarkPx  string `json:"markPx"`
	Upl     string `json:"upl"`
}

type okxAlgoOrder struct {
	AlgoID      string `json:"algoId"`
	AlgoClOrdID string `json:"algoClOrdId"`
	InstID      string `json:"instId"`
	OrdType     string `json:"ordType"` // "oco" | "conditional"
	State       string `json:"state"`   // "live" | "effective" | "canceled"
	SlTriggerPx string `json:"slTriggerPx"`
	TpTriggerPx string `json:"tpTriggerPx"`
	ActualPx    string `json:"actualPx"`
	TriggerTime string `json:"triggerTime"`
	UTime       string `json:"uTime"`
}

type okxOrderHistory struct {
	OrdID      string `json:"ordId"`
	ClOrdID    string `json:"clOrdId"`
	InstID     string `json:"instId"`
	Side       string `json:"side"`
	State      string `json:"state"`
	AvgPx      string `json:"avgPx"`
	AccFillSz  string `json:"accFillSz"`
	ReduceOnly string `json:"reduceOnly"`
	CTime      string `json:"cTime"`
	UTime      string `json:"uTime"`
}

func (c *Client) OpenPosition(ctx context.Context, req broker.OpenRequest) (broker.OpenResult, error) {
	if !c.Connected() {
		return broker.OpenResult{}, broker.ErrNotConnected
	}
	norm, info, err := getInstrument(ctx, c.tr, req.Symbol)
	if err != nil {
		return broker.OpenResult{}, err
	}
	sideLower := strings.ToLower(strings.TrimSpace(req.Side))
	if sideLower != "buy" && sideLower != "sell" {
		return broker.OpenResult{}, fmt.Errorf("%w: sisi order %q tidak sah", broker.ErrUnsupported, req.Side)
	}

	contracts := info.coinsToContracts(req.Lots)
	if contracts < info.contractMinSz || contracts <= 0 {
		return broker.OpenResult{}, fmt.Errorf("%w: kuantitas %.6f koin (%.4f kontrak) di bawah minimum OKX %.4f kontrak",
			broker.ErrUnsupported, req.Lots, contracts, info.contractMinSz)
	}

	// Guard One-Way Mode: tolak bila simbol sudah memiliki posisi aktif (mis. posisi manual user).
	existing, err := c.fetchPositions(ctx, norm)
	if err != nil {
		return broker.OpenResult{}, fmt.Errorf("memeriksa posisi aktif %s: %w", norm, err)
	}
	if len(existing) > 0 {
		return broker.OpenResult{}, fmt.Errorf("%w: %s", broker.ErrExistingPosition, norm)
	}

	tdMode := model.MarginModeIsolated
	if strings.EqualFold(strings.TrimSpace(req.MarginMode), model.MarginModeCross) {
		tdMode = model.MarginModeCross
	}

	// 1. Atur Leverage + Margin Mode per instrumen.
	if req.Leverage > 0 {
		if err := c.tr.doSignedPost(ctx, "/api/v5/account/set-leverage", map[string]any{
			"instId":  norm,
			"lever":   strconv.Itoa(req.Leverage),
			"mgnMode": tdMode,
		}, nil); err != nil {
			return broker.OpenResult{}, fmt.Errorf("mengatur leverage %dx (%s): %w", req.Leverage, tdMode, err)
		}
	}

	// 2. Kirim Market Order dengan attachAlgoOrds (SL & TP atomik di server OKX).
	rawClientID := strings.TrimSpace(req.ClientID)
	if rawClientID == "" {
		rawClientID = fmt.Sprintf("%s-%d", norm, c.tr.now().UnixNano())
	}
	clOrdID := broker.ShortClientOrderID(entryClOrdPrefix, rawClientID)

	roundedSL := RoundToTick(req.StopLoss, info.spec.TickSize)
	roundedTP := RoundToTick(req.TakeProfit, info.spec.TickSize)

	orderBody := map[string]any{
		"instId":  norm,
		"tdMode":  tdMode,
		"side":    sideLower,
		"ordType": "market",
		"sz":      formatByStep(contracts, info.contractLotSz),
		"clOrdId": clOrdID,
	}
	if roundedSL > 0 || roundedTP > 0 {
		algo := map[string]any{
			"attachAlgoClOrdId": broker.ShortClientOrderID("ilaa", clOrdID),
		}
		if roundedSL > 0 {
			algo["slTriggerPx"] = formatByStep(roundedSL, info.spec.TickSize)
			algo["slOrdPx"] = "-1"
			algo["slTriggerPxType"] = "mark"
		}
		if roundedTP > 0 {
			algo["tpTriggerPx"] = formatByStep(roundedTP, info.spec.TickSize)
			algo["tpOrdPx"] = "-1"
			algo["tpTriggerPxType"] = "mark"
		}
		orderBody["attachAlgoOrds"] = []map[string]any{algo}
	}

	var orderResp []struct {
		OrdID   string `json:"ordId"`
		ClOrdID string `json:"clOrdId"`
		SCode   string `json:"sCode"`
		SMsg    string `json:"sMsg"`
	}
	if err := c.tr.doSignedPost(ctx, "/api/v5/trade/order", orderBody, &orderResp); err != nil {
		return broker.OpenResult{}, fmt.Errorf("membuka posisi market %s: %w", norm, err)
	}
	if len(orderResp) == 0 {
		return broker.OpenResult{}, fmt.Errorf("respons order okx kosong untuk %s", norm)
	}
	if orderResp[0].SCode != "" && orderResp[0].SCode != "0" {
		return broker.OpenResult{}, fmt.Errorf("membuka posisi market %s: %w", norm, translateAPIError(&APIError{
			HTTPStatus: http.StatusOK,
			Code:       orderResp[0].SCode,
			Msg:        orderResp[0].SMsg,
		}))
	}
	if strings.TrimSpace(orderResp[0].ClOrdID) != "" {
		clOrdID = strings.TrimSpace(orderResp[0].ClOrdID)
	}

	execPrice, execContracts := c.resolveFill(ctx, norm, orderResp[0].OrdID, contracts)
	if execPrice <= 0 {
		if p, pErr := c.CurrentPrice(ctx, norm); pErr == nil {
			execPrice = p
		}
	}

	c.mu.Lock()
	c.tickets[norm] = clOrdID
	c.mu.Unlock()

	return broker.OpenResult{
		Ticket:        formatTicket(norm, clOrdID),
		ExecutedPrice: execPrice,
		Lots:          info.contractsToCoins(execContracts),
		StopLoss:      roundedSL,
		TakeProfit:    roundedTP,
	}, nil
}

func (c *Client) resolveFill(ctx context.Context, norm, ordID string, fallbackContracts float64) (float64, float64) {
	if strings.TrimSpace(ordID) != "" {
		var data []okxOrderHistory
		if err := c.tr.doSignedGet(ctx, "/api/v5/trade/order", url.Values{
			"instId": {norm},
			"ordId":  {ordID},
		}, &data); err == nil && len(data) > 0 {
			avg, _ := strconv.ParseFloat(data[0].AvgPx, 64)
			filled, _ := strconv.ParseFloat(data[0].AccFillSz, 64)
			if filled <= 0 {
				filled = fallbackContracts
			}
			if avg > 0 {
				return avg, filled
			}
		}
	}
	if positions, err := c.fetchPositions(ctx, norm); err == nil && len(positions) > 0 {
		avg, _ := strconv.ParseFloat(positions[0].AvgPx, 64)
		sz, _ := strconv.ParseFloat(positions[0].Pos, 64)
		if math.Abs(sz) <= 0 {
			sz = fallbackContracts
		}
		return avg, math.Abs(sz)
	}
	return 0, fallbackContracts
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

	algos, _ := c.fetchPendingAlgos(ctx, "")
	type sltp struct{ sl, tp float64 }
	protByInst := make(map[string]sltp)
	for _, a := range algos {
		cur := protByInst[a.InstID]
		if v, _ := strconv.ParseFloat(a.SlTriggerPx, 64); v > 0 {
			cur.sl = v
		}
		if v, _ := strconv.ParseFloat(a.TpTriggerPx, 64); v > 0 {
			cur.tp = v
		}
		protByInst[a.InstID] = cur
	}

	out := make([]broker.PositionState, 0, len(positions))
	for _, p := range positions {
		contracts, _ := strconv.ParseFloat(p.Pos, 64)
		if contracts == 0 {
			continue
		}
		side := "BUY"
		if contracts < 0 {
			side = "SELL"
		}
		// Konversi kontrak -> koin lewat info instrumen yang di-cache.
		coins := math.Abs(contracts)
		if _, info, infoErr := getInstrument(ctx, c.tr, p.InstID); infoErr == nil {
			coins = info.contractsToCoins(math.Abs(contracts))
		}

		entryPrice, _ := strconv.ParseFloat(p.AvgPx, 64)
		markPrice, _ := strconv.ParseFloat(p.MarkPx, 64)
		pnl, _ := strconv.ParseFloat(p.Upl, 64)
		prot := protByInst[p.InstID]

		c.mu.RLock()
		entryID := c.tickets[p.InstID]
		c.mu.RUnlock()

		// Tahan restart: bila memori kosong, pulihkan clOrdId entry dari /api/v5/trade/orders-history.
		if entryID == "" {
			if recovered := c.recoverLatestEntryID(ctx, p.InstID, 0); recovered != "" {
				entryID = recovered
				c.mu.Lock()
				c.tickets[p.InstID] = entryID
				c.mu.Unlock()
			} else {
				entryID = "manual"
			}
		}

		out = append(out, broker.PositionState{
			Ticket:       formatTicket(p.InstID, entryID),
			Symbol:       p.InstID,
			Side:         side,
			Lots:         coins,
			OpenPrice:    entryPrice,
			CurrentPrice: markPrice,
			StopLoss:     prot.sl,
			TakeProfit:   prot.tp,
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
	_, info, err := getInstrument(ctx, c.tr, norm)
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
	pos := positions[0]

	hasNewSL := req.StopLoss != nil && *req.StopLoss > 0
	hasNewTP := req.TakeProfit != nil && *req.TakeProfit > 0
	if !hasNewSL && !hasNewTP {
		return nil
	}

	algos, err := c.fetchPendingAlgos(ctx, norm)
	if err != nil {
		return err
	}

	// Jika sudah ada algo order SL/TP aktif -> ubah langsung lewat /api/v5/trade/amend-algos.
	if len(algos) > 0 {
		target := algos[0]
		amendBody := map[string]any{
			"instId": norm,
			"algoId": target.AlgoID,
		}
		if hasNewSL {
			amendBody["newSlTriggerPx"] = formatByStep(RoundToTick(*req.StopLoss, info.spec.TickSize), info.spec.TickSize)
			amendBody["newSlOrdPx"] = "-1"
			amendBody["newSlTriggerPxType"] = "mark"
		}
		if hasNewTP {
			amendBody["newTpTriggerPx"] = formatByStep(RoundToTick(*req.TakeProfit, info.spec.TickSize), info.spec.TickSize)
			amendBody["newTpOrdPx"] = "-1"
			amendBody["newTpTriggerPxType"] = "mark"
		}
		var amendResp []struct {
			AlgoID string `json:"algoId"`
			SCode  string `json:"sCode"`
			SMsg   string `json:"sMsg"`
		}
		if err := c.tr.doSignedPost(ctx, "/api/v5/trade/amend-algos", amendBody, &amendResp); err != nil {
			return fmt.Errorf("mengubah SL/TP %s: %w", norm, err)
		}
		if len(amendResp) > 0 && amendResp[0].SCode != "" && amendResp[0].SCode != "0" {
			return fmt.Errorf("mengubah SL/TP %s: %w", norm, translateAPIError(&APIError{
				HTTPStatus: http.StatusOK,
				Code:       amendResp[0].SCode,
				Msg:        amendResp[0].SMsg,
			}))
		}
		return nil
	}

	// Fallback bila algo order lama sudah dihapus manual: pasang baru lewat /api/v5/trade/order-algo.
	contracts, _ := strconv.ParseFloat(pos.Pos, 64)
	closeSide := "sell"
	if contracts < 0 {
		closeSide = "buy"
	}
	ordType := "conditional"
	if hasNewSL && hasNewTP {
		ordType = "oco"
	}
	tdMode := pos.MgnMode
	if tdMode == "" {
		tdMode = model.MarginModeIsolated
	}
	algoBody := map[string]any{
		"instId":        norm,
		"tdMode":        tdMode,
		"side":          closeSide,
		"ordType":       ordType,
		"closeFraction": "1",
		"reduceOnly":    true,
	}
	if hasNewSL {
		algoBody["slTriggerPx"] = formatByStep(RoundToTick(*req.StopLoss, info.spec.TickSize), info.spec.TickSize)
		algoBody["slOrdPx"] = "-1"
		algoBody["slTriggerPxType"] = "mark"
	}
	if hasNewTP {
		algoBody["tpTriggerPx"] = formatByStep(RoundToTick(*req.TakeProfit, info.spec.TickSize), info.spec.TickSize)
		algoBody["tpOrdPx"] = "-1"
		algoBody["tpTriggerPxType"] = "mark"
	}
	if err := c.tr.doSignedPost(ctx, "/api/v5/trade/order-algo", algoBody, nil); err != nil {
		return fmt.Errorf("memasang ulang SL/TP %s: %w", norm, err)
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
	_, info, err := getInstrument(ctx, c.tr, norm)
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
	posContractsSigned, _ := strconv.ParseFloat(pos.Pos, 64)
	posContracts := math.Abs(posContractsSigned)
	if posContracts <= 0 {
		return broker.PartialCloseResult{}, broker.ErrPositionNotFound
	}

	closeContracts := posContracts
	fullClose := true
	if req.Lots > 0 {
		wantedContracts := info.coinsToContracts(req.Lots)
		if wantedContracts < info.contractMinSz || wantedContracts <= 0 {
			return broker.PartialCloseResult{}, fmt.Errorf("%w: kuantitas partial close terlalu kecil", broker.ErrUnsupported)
		}
		if wantedContracts < posContracts-info.contractLotSz/2 {
			closeContracts = wantedContracts
			fullClose = false
		}
	}

	closeSide := "sell"
	if posContractsSigned < 0 {
		closeSide = "buy"
	}
	tdMode := pos.MgnMode
	if tdMode == "" {
		tdMode = model.MarginModeIsolated
	}
	rawKey := strings.TrimSpace(req.IdempotencyKey)
	if rawKey == "" {
		rawKey = fmt.Sprintf("%s-%d", req.Ticket, c.tr.now().UnixNano())
	}

	var closeResp []struct {
		OrdID string `json:"ordId"`
		SCode string `json:"sCode"`
		SMsg  string `json:"sMsg"`
	}
	err = c.tr.doSignedPost(ctx, "/api/v5/trade/order", map[string]any{
		"instId":     norm,
		"tdMode":     tdMode,
		"side":       closeSide,
		"ordType":    "market",
		"sz":         formatByStep(closeContracts, info.contractLotSz),
		"reduceOnly": true,
		"clOrdId":    broker.ShortClientOrderID(closeClOrdPrefix, rawKey),
	}, &closeResp)
	if err != nil {
		return broker.PartialCloseResult{}, fmt.Errorf("menutup posisi %s: %w", norm, err)
	}
	if len(closeResp) > 0 && closeResp[0].SCode != "" && closeResp[0].SCode != "0" {
		return broker.PartialCloseResult{}, fmt.Errorf("menutup posisi %s: %w", norm, translateAPIError(&APIError{
			HTTPStatus: http.StatusOK,
			Code:       closeResp[0].SCode,
			Msg:        closeResp[0].SMsg,
		}))
	}

	// Jika posisi ditutup penuh (100%), bersihkan sisa pending algo SL/TP agar tidak menggantung.
	if fullClose {
		if pending, listErr := c.fetchPendingAlgos(ctx, norm); listErr == nil && len(pending) > 0 {
			cancels := make([]map[string]string, 0, len(pending))
			for _, a := range pending {
				cancels = append(cancels, map[string]string{
					"instId": norm,
					"algoId": a.AlgoID,
				})
			}
			_ = c.tr.doSignedPost(ctx, "/api/v5/trade/cancel-algos", cancels, nil)
		}
		c.mu.Lock()
		delete(c.tickets, norm)
		c.mu.Unlock()
	}

	return broker.PartialCloseResult{
		ClosedLots: info.contractsToCoins(closeContracts),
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

	var data []struct {
		InstID      string `json:"instId"`
		Type        string `json:"type"` // 1=partial, 2=close all, 3=liquidation, 4=partial liq, 5=ADL
		CloseAvgPx  string `json:"closeAvgPx"`
		RealizedPnl string `json:"realizedPnl"` // sudah mencakup fee dan funding fee di OKX V5
		Pnl         string `json:"pnl"`
		UTime       string `json:"uTime"`
	}
	err := c.tr.doSignedGet(ctx, "/api/v5/account/positions-history", url.Values{
		"instType": {"SWAP"},
		"limit":    {"100"},
	}, &data)
	if err != nil {
		return nil, fmt.Errorf("membaca positions-history okx: %w", err)
	}
	if len(data) == 0 {
		return nil, nil
	}

	ordersByInst := make(map[string][]okxOrderHistory)
	algosByInst := make(map[string][]okxAlgoOrder)
	out := make([]broker.ClosedPosition, 0, len(data))

	for _, item := range data {
		uTimeMs, _ := strconv.ParseInt(item.UTime, 10, 64)
		if uTimeMs < startMs {
			continue
		}
		norm := item.InstID

		orders, ok := ordersByInst[norm]
		if !ok {
			orders, _ = c.fetchOrderHistory(ctx, norm, 50)
			ordersByInst[norm] = orders
		}
		algos, ok := algosByInst[norm]
		if !ok {
			algos, _ = c.fetchEffectiveAlgos(ctx, norm)
			algosByInst[norm] = algos
		}

		entryID := matchEntryIDFromOrders(orders, uTimeMs)
		if entryID == "" {
			c.mu.RLock()
			entryID = c.tickets[norm]
			c.mu.RUnlock()
		}
		if entryID == "" {
			entryID = item.UTime
		}

		exitPx, _ := strconv.ParseFloat(item.CloseAvgPx, 64)
		netPnl, _ := strconv.ParseFloat(item.RealizedPnl, 64)
		if item.RealizedPnl == "" {
			netPnl, _ = strconv.ParseFloat(item.Pnl, 64)
		}
		reason := classifyCloseReason(item.Type, exitPx, uTimeMs, algos)

		out = append(out, broker.ClosedPosition{
			Ticket:    formatTicket(norm, entryID),
			ExitPrice: exitPx,
			Profit:    math.Round(netPnl*1e8) / 1e8,
			Reason:    reason,
			ClosedAt:  uTimeMs / 1000,
		})
	}
	return out, nil
}

func (c *Client) fetchPositions(ctx context.Context, instID string) ([]okxPosition, error) {
	params := url.Values{"instType": {"SWAP"}}
	if instID != "" {
		params.Set("instId", instID)
	}
	var data []okxPosition
	if err := c.tr.doSignedGet(ctx, "/api/v5/account/positions", params, &data); err != nil {
		return nil, err
	}
	active := make([]okxPosition, 0, len(data))
	for _, p := range data {
		sz, _ := strconv.ParseFloat(p.Pos, 64)
		if sz != 0 {
			active = append(active, p)
		}
	}
	return active, nil
}

func (c *Client) fetchPendingAlgos(ctx context.Context, instID string) ([]okxAlgoOrder, error) {
	out := make([]okxAlgoOrder, 0, 4)
	for _, ordType := range []string{"oco", "conditional"} {
		params := url.Values{
			"instType": {"SWAP"},
			"ordType":  {ordType},
		}
		if instID != "" {
			params.Set("instId", instID)
		}
		var data []okxAlgoOrder
		if err := c.tr.doSignedGet(ctx, "/api/v5/trade/orders-algo-pending", params, &data); err != nil {
			return nil, err
		}
		out = append(out, data...)
	}
	return out, nil
}

func (c *Client) fetchEffectiveAlgos(ctx context.Context, instID string) ([]okxAlgoOrder, error) {
	out := make([]okxAlgoOrder, 0, 4)
	for _, ordType := range []string{"oco", "conditional"} {
		params := url.Values{
			"instType": {"SWAP"},
			"instId":   {instID},
			"ordType":  {ordType},
			"state":    {"effective"},
			"limit":    {"20"},
		}
		var data []okxAlgoOrder
		if err := c.tr.doSignedGet(ctx, "/api/v5/trade/orders-algo-history", params, &data); err != nil {
			continue
		}
		out = append(out, data...)
	}
	return out, nil
}

func (c *Client) fetchOrderHistory(ctx context.Context, instID string, limit int) ([]okxOrderHistory, error) {
	var data []okxOrderHistory
	err := c.tr.doSignedGet(ctx, "/api/v5/trade/orders-history", url.Values{
		"instType": {"SWAP"},
		"instId":   {instID},
		"limit":    {strconv.Itoa(limit)},
	}, &data)
	if err != nil {
		return nil, err
	}
	return data, nil
}

func (c *Client) recoverLatestEntryID(ctx context.Context, instID string, beforeMs int64) string {
	orders, err := c.fetchOrderHistory(ctx, instID, 30)
	if err != nil {
		return ""
	}
	return matchEntryIDFromOrders(orders, beforeMs)
}

func matchEntryIDFromOrders(orders []okxOrderHistory, beforeMs int64) string {
	var bestID string
	var bestTime int64 = -1
	for _, ord := range orders {
		if strings.EqualFold(ord.ReduceOnly, "true") {
			continue
		}
		if !strings.HasPrefix(ord.ClOrdID, entryClOrdPrefix) || strings.HasPrefix(ord.ClOrdID, closeClOrdPrefix) {
			continue
		}
		state := strings.ToLower(ord.State)
		if state != "" && state != "filled" && state != "partially_filled" {
			continue
		}
		ts, _ := strconv.ParseInt(ord.CTime, 10, 64)
		if beforeMs > 0 && ts > beforeMs+5000 {
			continue
		}
		if ts >= bestTime {
			bestTime = ts
			bestID = ord.ClOrdID
		}
	}
	return bestID
}

func classifyCloseReason(closeType string, exitPx float64, closeTimeMs int64, effectiveAlgos []okxAlgoOrder) broker.CloseReason {
	// 3 = liquidation, 4 = partial liquidation.
	if closeType == "3" || closeType == "4" {
		return broker.CloseReasonSL
	}
	for _, a := range effectiveAlgos {
		trigMs, _ := strconv.ParseInt(a.TriggerTime, 10, 64)
		if trigMs == 0 {
			trigMs, _ = strconv.ParseInt(a.UTime, 10, 64)
		}
		if trigMs > 0 && math.Abs(float64(closeTimeMs-trigMs)) > 15_000 {
			continue
		}
		slPx, _ := strconv.ParseFloat(a.SlTriggerPx, 64)
		tpPx, _ := strconv.ParseFloat(a.TpTriggerPx, 64)
		if slPx > 0 && tpPx == 0 {
			return broker.CloseReasonSL
		}
		if tpPx > 0 && slPx == 0 {
			return broker.CloseReasonTP
		}
		if slPx > 0 && tpPx > 0 && exitPx > 0 {
			if math.Abs(exitPx-tpPx) <= math.Abs(exitPx-slPx) {
				return broker.CloseReasonTP
			}
			return broker.CloseReasonSL
		}
	}
	if closeType == "1" || closeType == "2" {
		return broker.CloseReasonManual
	}
	return broker.CloseReasonOther
}

func formatTicket(instID, entryID string) string {
	return instID + ":" + entryID
}

func parseTicket(ticket, fallbackSymbol string) (string, string) {
	if parts := strings.SplitN(strings.TrimSpace(ticket), ":", 2); len(parts) == 2 {
		return NormalizeSymbol(parts[0]), strings.TrimSpace(parts[1])
	}
	return NormalizeSymbol(fallbackSymbol), strings.TrimSpace(ticket)
}
