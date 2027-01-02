package ctrader

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/diegobernardes/ctrader"
	"github.com/diegobernardes/ctrader/openapi"
	"google.golang.org/protobuf/proto"

	"ila/backend/internal/broker"
	"ila/backend/internal/broker/symmatch"
	"ila/backend/internal/ctraderapi"
)

const defaultCommandTimeout = 15 * time.Second

var (
	errMissingAccessToken = errors.New("access_token cTrader kosong")
	errMissingAccountID   = errors.New("ctidTraderAccountId cTrader kosong")
)

func commandContext(ctx context.Context) (context.Context, context.CancelFunc) {
	if ctx == nil {
		return context.WithTimeout(context.Background(), defaultCommandTimeout)
	}
	if deadline, ok := ctx.Deadline(); ok && time.Until(deadline) <= defaultCommandTimeout {
		return context.WithCancel(ctx)
	}
	return context.WithTimeout(ctx, defaultCommandTimeout)
}

func isTransportOrTimeoutError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.DeadlineExceeded) ||
		errors.Is(err, io.EOF) ||
		errors.Is(err, io.ErrUnexpectedEOF) ||
		errors.Is(err, net.ErrClosed) {
		return true
	}
	var netErr net.Error
	if errors.As(err, &netErr) {
		return true
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "eof") ||
		strings.Contains(msg, "broken pipe") ||
		strings.Contains(msg, "connection reset") ||
		strings.Contains(msg, "closed network connection") ||
		strings.Contains(msg, "client stopped")
}

func mapOrderError(code, desc string) error {
	switch strings.ToUpper(strings.TrimSpace(code)) {
	case "NOT_ENOUGH_MONEY", "INSUFFICIENT_MARGIN":
		return fmt.Errorf("%w: cTrader order error [%s]: %s", broker.ErrInsufficientMargin, code, desc)
	default:
		return fmt.Errorf("cTrader order error [%s]: %s", code, desc)
	}
}

type symbolMeta struct {
	id         int64
	name       string
	baseCur    string
	quoteCur   string
	digits     int
	pipPos     int
	lotMult    int64
	minVolume  int64
	maxVolume  int64
	stepVolume int64
	detailed   bool
}

type Client struct {
	accountID           string
	defaultClientID     string
	defaultClientSecret string

	mu               sync.Mutex
	sock             *sharedSocket
	client           *ctrader.Client
	authed           bool
	creds            broker.Credentials
	ctidAccID        int64
	live             bool
	accountCurrency  string
	onTokenRefreshed func(ctx context.Context, accessToken, refreshToken string)

	// Peta aset & simbol dinamis per akun (diisi dari ProtoOAAssetListReq & ProtoOASymbolsListReq).
	assets     map[int64]string
	symbolMap  map[string]int64
	idToSym    map[int64]string
	symCur     map[int64][2]string
	candidates []symmatch.Candidate
	symMeta    map[int64]symbolMeta

	// Cache kutipan spot real-time dari ProtoOASpotEvent.
	spots           map[int64]broker.Quote
	subscribedSpots map[int64]bool
	spotWaiters     map[int64][]chan broker.Quote
}

func New(accountID string, defaultClientID, defaultClientSecret string) *Client {
	if defaultClientID == "" {
		defaultClientID = os.Getenv("CTRADER_CLIENT_ID")
	}
	if defaultClientSecret == "" {
		defaultClientSecret = os.Getenv("CTRADER_CLIENT_SECRET")
	}

	return &Client{
		accountID:           accountID,
		defaultClientID:     defaultClientID,
		defaultClientSecret: defaultClientSecret,
		assets:              make(map[int64]string),
		symbolMap:           make(map[string]int64),
		idToSym:             make(map[int64]string),
		symCur:              make(map[int64][2]string),
		symMeta:             make(map[int64]symbolMeta),
		spots:               make(map[int64]broker.Quote),
		subscribedSpots:     make(map[int64]bool),
		spotWaiters:         make(map[int64][]chan broker.Quote),
	}
}

// SetOnTokenRefreshed memasang callback opsional agar runner menyimpan token
// cTrader hasil refresh kembali ke database terenkripsi.
func (c *Client) SetOnTokenRefreshed(fn func(ctx context.Context, accessToken, refreshToken string)) {
	c.mu.Lock()
	c.onTokenRefreshed = fn
	c.mu.Unlock()
}

func (c *Client) Platform() string {
	return "ctrader"
}

func (c *Client) AccountID() string {
	return c.accountID
}

func (c *Client) Connected() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.client != nil && c.authed
}

func (c *Client) invalidateAuth() {
	c.mu.Lock()
	c.authed = false
	c.subscribedSpots = make(map[int64]bool)
	c.mu.Unlock()
}

func (c *Client) handleCommandError(sock *sharedSocket, err error) {
	if err == nil || errors.Is(err, context.Canceled) {
		return
	}
	c.invalidateAuth()
	if sock != nil && isTransportOrTimeoutError(err) {
		dropSharedSocket(sock.key, sock)
	}
}

func (c *Client) Close() error {
	c.mu.Lock()
	sock := c.sock
	accID := c.ctidAccID
	c.authed = false
	c.client = nil
	c.sock = nil
	c.subscribedSpots = make(map[int64]bool)
	c.mu.Unlock()

	if sock != nil && accID != 0 {
		sock.unregister(accID, c)
	}
	return nil
}

func (c *Client) Connect(ctx context.Context, creds broker.Credentials) error {
	token := strings.TrimSpace(creds.Token)
	if token == "" {
		return fmt.Errorf("%w: %v", broker.ErrInvalidCredentials, errMissingAccessToken)
	}

	ctidStr := strings.TrimSpace(creds.Extra["ctid_trader_account_id"])
	if ctidStr == "" {
		ctidStr = strings.TrimSpace(creds.Login)
	}
	if ctidStr == "" {
		return fmt.Errorf("%w: %v", broker.ErrInvalidCredentials, errMissingAccountID)
	}

	ctidAccID, err := strconv.ParseInt(ctidStr, 10, 64)
	if err != nil {
		return fmt.Errorf("%w: ctidTraderAccountId '%s' tidak sah: %v", broker.ErrInvalidCredentials, ctidStr, err)
	}

	clientID := strings.TrimSpace(creds.Extra["client_id"])
	if clientID == "" {
		clientID = c.defaultClientID
	}
	clientSecret := strings.TrimSpace(creds.Extra["client_secret"])
	if clientSecret == "" {
		clientSecret = c.defaultClientSecret
	}
	if clientID == "" || clientSecret == "" {
		return fmt.Errorf("%w: cTrader ClientID atau ClientSecret belum disiapkan", broker.ErrInvalidCredentials)
	}

	live := creds.Extra["live"] == "true"

	sock, err := getSharedSocket(clientID, clientSecret, live)
	if err != nil {
		return fmt.Errorf("%w: %v", broker.ErrNotConnected, err)
	}

	authErr := authorizeAccount(ctx, sock.oa, ctidAccID, token)
	if authErr != nil && isTransportOrTimeoutError(authErr) {
		dropSharedSocket(sock.key, sock)
		return fmt.Errorf("%w: autentikasi akun cTrader timeout/terputus: %v", broker.ErrNotConnected, authErr)
	}
	if authErr != nil {
		// Coba perbarui access_token otomatis bila refresh_token tersedia.
		refreshToken := strings.TrimSpace(creds.Extra["refresh_token"])
		if refreshToken != "" {
			apiClient := ctraderapi.NewClient(clientID, clientSecret, "")
			if refreshed, refErr := apiClient.RefreshToken(ctx, refreshToken); refErr == nil && refreshed.AccessToken != "" {
				token = refreshed.AccessToken
				creds.Token = token
				if refreshed.RefreshToken != "" {
					if creds.Extra == nil {
						creds.Extra = make(map[string]string)
					}
					creds.Extra["refresh_token"] = refreshed.RefreshToken
				}
				if retryErr := authorizeAccount(ctx, sock.oa, ctidAccID, token); retryErr == nil {
					authErr = nil
					c.mu.Lock()
					cb := c.onTokenRefreshed
					c.mu.Unlock()
					if cb != nil {
						cb(ctx, token, creds.Extra["refresh_token"])
					}
				} else {
					authErr = retryErr
				}
			}
		}
	}
	if authErr != nil {
		if isTransportOrTimeoutError(authErr) {
			dropSharedSocket(sock.key, sock)
			return fmt.Errorf("%w: autentikasi akun cTrader timeout/terputus: %v", broker.ErrNotConnected, authErr)
		}
		return fmt.Errorf("%w: autentikasi akun cTrader gagal: %v", broker.ErrInvalidCredentials, authErr)
	}

	c.mu.Lock()
	prevSock := c.sock
	prevAccID := c.ctidAccID
	c.sock = sock
	c.client = sock.oa
	c.authed = true
	c.creds = creds
	c.ctidAccID = ctidAccID
	c.live = live
	c.subscribedSpots = make(map[int64]bool)
	c.mu.Unlock()

	if prevSock != nil && (prevSock != sock || prevAccID != ctidAccID) {
		prevSock.unregister(prevAccID, c)
	}
	sock.register(ctidAccID, c)

	// Muat daftar aset & simbol asli broker ini agar mata uang akun dan ID simbol selalu tepat lintas broker.
	if err := c.loadAssets(ctx, sock, ctidAccID); err != nil {
		c.handleCommandError(sock, err)
	}
	if err := c.loadSymbols(ctx, sock, ctidAccID); err != nil {
		c.handleCommandError(sock, err)
	}
	return nil
}

func (c *Client) loadAssets(ctx context.Context, sock *sharedSocket, ctidAccID int64) error {
	cmdCtx, cancel := commandContext(ctx)
	defer cancel()
	res, err := ctrader.Command[*openapi.ProtoOAAssetListReq, *openapi.ProtoOAAssetListRes](
		cmdCtx,
		sock.oa,
		&openapi.ProtoOAAssetListReq{
			CtidTraderAccountId: &ctidAccID,
		},
	)
	if err != nil {
		return err
	}
	assets := make(map[int64]string, len(res.GetAsset()))
	for _, a := range res.GetAsset() {
		name := symmatch.NormalizeCurrency(a.GetName())
		if name == "" {
			name = symmatch.NormalizeCurrency(a.GetDisplayName())
		}
		if name != "" {
			assets[a.GetAssetId()] = name
		}
	}
	c.mu.Lock()
	c.assets = assets
	c.mu.Unlock()
	return nil
}

func authorizeAccount(ctx context.Context, oa *ctrader.Client, ctidAccID int64, accessToken string) error {
	cmdCtx, cancel := commandContext(ctx)
	defer cancel()
	_, err := ctrader.Command[*openapi.ProtoOAAccountAuthReq, *openapi.ProtoOAAccountAuthRes](
		cmdCtx,
		oa,
		&openapi.ProtoOAAccountAuthReq{
			CtidTraderAccountId: &ctidAccID,
			AccessToken:         &accessToken,
		},
	)
	return err
}

func (c *Client) loadSymbols(ctx context.Context, sock *sharedSocket, ctidAccID int64) error {
	cmdCtx, cancel := commandContext(ctx)
	defer cancel()
	res, err := ctrader.Command[*openapi.ProtoOASymbolsListReq, *openapi.ProtoOASymbolsListRes](
		cmdCtx,
		sock.oa,
		&openapi.ProtoOASymbolsListReq{
			CtidTraderAccountId: &ctidAccID,
		},
	)
	if err != nil {
		return err
	}

	c.mu.Lock()
	assets := c.assets
	c.mu.Unlock()

	symMap := make(map[string]int64, len(res.GetSymbol())*2)
	idMap := make(map[int64]string, len(res.GetSymbol()))
	symCur := make(map[int64][2]string, len(res.GetSymbol()))
	candidates := make([]symmatch.Candidate, 0, len(res.GetSymbol()))

	// Dua tahap: nama persis lebih diprioritaskan daripada alias/stripped suffix.
	for _, s := range res.GetSymbol() {
		if !s.GetEnabled() {
			continue
		}
		id := s.GetSymbolId()
		raw := strings.ToUpper(strings.TrimSpace(s.GetSymbolName()))
		if raw == "" {
			continue
		}
		baseCur := assets[s.GetBaseAssetId()]
		quoteCur := assets[s.GetQuoteAssetId()]
		idMap[id] = raw
		symMap[raw] = id
		symCur[id] = [2]string{baseCur, quoteCur}
		candidates = append(candidates, symmatch.Candidate{
			Raw:           raw,
			BaseCurrency:  baseCur,
			QuoteCurrency: quoteCur,
			Tradeable:     true,
		})
	}
	for _, s := range res.GetSymbol() {
		if !s.GetEnabled() {
			continue
		}
		id := s.GetSymbolId()
		canonical := normalizeBrokerSymbol(s.GetSymbolName())
		if canonical != "" {
			if _, exists := symMap[canonical]; !exists {
				symMap[canonical] = id
			}
		}
	}

	c.mu.Lock()
	c.symbolMap = symMap
	c.idToSym = idMap
	c.symCur = symCur
	c.candidates = candidates
	c.mu.Unlock()
	return nil
}

// normalizeBrokerSymbol menyamakan variasi penamaan simbol antar broker cTrader
// (mis. "XAUUSD.r", "GOLD", "US100.cash", "NAS100", "XAUUSDc") ke simbol standar ILA.
func normalizeBrokerSymbol(raw string) string {
	return symmatch.Canonical(raw)
}

func (c *Client) resolveSymbolID(symbol string) (int64, bool) {
	raw := strings.ToUpper(strings.TrimSpace(symbol))
	norm := normalizeBrokerSymbol(symbol)

	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.candidates) > 0 {
		if best, ok := symmatch.Resolve(symbol, c.candidates); ok {
			if id, exists := c.symbolMap[strings.ToUpper(best.Raw)]; exists {
				return id, true
			}
		}
	}
	if id, ok := c.symbolMap[raw]; ok {
		return id, true
	}
	if id, ok := c.symbolMap[norm]; ok {
		return id, true
	}
	return 0, false
}

func (c *Client) ensureSymbolMeta(ctx context.Context, symbol string) (symbolMeta, error) {
	symID, ok := c.resolveSymbolID(symbol)
	if !ok {
		return symbolMeta{}, fmt.Errorf("%w: simbol %s tidak tersedia di akun cTrader ini", broker.ErrUnsupported, symbol)
	}

	c.mu.Lock()
	meta, exists := c.symMeta[symID]
	sock := c.sock
	client := c.client
	authed := c.authed
	ctidAccID := c.ctidAccID
	rawName := c.idToSym[symID]
	c.mu.Unlock()

	if exists && meta.detailed {
		return meta, nil
	}
	if client == nil || !authed {
		return symbolMeta{}, broker.ErrNotConnected
	}

	cmdCtx, cancel := commandContext(ctx)
	defer cancel()
	res, err := ctrader.Command[*openapi.ProtoOASymbolByIdReq, *openapi.ProtoOASymbolByIdRes](
		cmdCtx,
		client,
		&openapi.ProtoOASymbolByIdReq{
			CtidTraderAccountId: &ctidAccID,
			SymbolId:            []int64{symID},
		},
	)
	if err != nil {
		c.handleCommandError(sock, err)
		return symbolMeta{}, fmt.Errorf("mengambil spesifikasi simbol %s: %w", symbol, err)
	}

	for _, s := range res.GetSymbol() {
		if s.GetSymbolId() != symID {
			continue
		}
		c.mu.Lock()
		curPair := c.symCur[symID]
		c.mu.Unlock()
		m := symbolMeta{
			id:         symID,
			name:       rawName,
			baseCur:    curPair[0],
			quoteCur:   curPair[1],
			digits:     int(s.GetDigits()),
			pipPos:     int(s.GetPipPosition()),
			lotMult:    s.GetLotSize(),
			minVolume:  s.GetMinVolume(),
			maxVolume:  s.GetMaxVolume(),
			stepVolume: s.GetStepVolume(),
			detailed:   true,
		}
		if m.lotMult <= 0 {
			m.lotMult = 10000000
		}
		if m.stepVolume <= 0 {
			m.stepVolume = 1
		}
		c.mu.Lock()
		c.symMeta[symID] = m
		c.mu.Unlock()
		return m, nil
	}

	return symbolMeta{}, fmt.Errorf("%w: spesifikasi simbol %s tidak ditemukan", broker.ErrUnsupported, symbol)
}

func volumeForLots(lots float64, meta symbolMeta) int64 {
	mult := meta.lotMult
	if mult <= 0 {
		mult = 10000000
	}
	raw := int64(math.Round(lots * float64(mult)))
	step := meta.stepVolume
	if step > 1 {
		raw = (raw / step) * step
	}
	if meta.minVolume > 0 && raw < meta.minVolume {
		raw = meta.minVolume
	}
	if meta.maxVolume > 0 && raw > meta.maxVolume {
		raw = meta.maxVolume
	}
	return raw
}

func (c *Client) onSpotEvent(ev *openapi.ProtoOASpotEvent) {
	symID := ev.GetSymbolId()
	c.mu.Lock()
	q := c.spots[symID]
	if ev.Bid != nil {
		q.Bid = float64(ev.GetBid()) / 100000.0
	}
	if ev.Ask != nil {
		q.Ask = float64(ev.GetAsk()) / 100000.0
	}
	if ev.Timestamp != nil && ev.GetTimestamp() > 0 {
		q.At = ev.GetTimestamp() / 1000
	} else {
		q.At = time.Now().Unix()
	}
	if q.Bid > 0 && q.Ask == 0 {
		q.Ask = q.Bid
	} else if q.Ask > 0 && q.Bid == 0 {
		q.Bid = q.Ask
	}
	c.spots[symID] = q

	var waiters []chan broker.Quote
	if q.Bid > 0 || q.Ask > 0 {
		waiters = c.spotWaiters[symID]
		delete(c.spotWaiters, symID)
	}
	c.mu.Unlock()

	for _, ch := range waiters {
		select {
		case ch <- q:
		default:
		}
	}
}

func (c *Client) Account(ctx context.Context) (broker.AccountSnapshot, error) {
	c.mu.Lock()
	sock := c.sock
	client := c.client
	authed := c.authed
	ctidAccID := c.ctidAccID
	c.mu.Unlock()

	if client == nil || !authed {
		return broker.AccountSnapshot{}, broker.ErrNotConnected
	}

	cmdCtx, cancel := commandContext(ctx)
	defer cancel()
	res, err := ctrader.Command[*openapi.ProtoOATraderReq, *openapi.ProtoOATraderRes](
		cmdCtx,
		client,
		&openapi.ProtoOATraderReq{
			CtidTraderAccountId: &ctidAccID,
		},
	)
	if err != nil {
		c.handleCommandError(sock, err)
		return broker.AccountSnapshot{}, fmt.Errorf("mengambil info trader: %w", err)
	}

	trader := res.GetTrader()
	moneyDigits := trader.GetMoneyDigits()
	div := math.Pow10(int(moneyDigits))
	balance := float64(trader.GetBalance()) / div

	c.mu.Lock()
	currency := c.assets[trader.GetDepositAssetId()]
	if currency == "" {
		currency = "USD"
	}
	c.accountCurrency = currency
	c.mu.Unlock()

	positions, _ := c.ListPositions(ctx)
	equity := balance
	for _, p := range positions {
		equity += p.Profit
	}

	return broker.AccountSnapshot{
		AccountID:  strconv.FormatInt(trader.GetTraderLogin(), 10),
		Currency:   currency,
		Balance:    math.Round(balance*100) / 100,
		Equity:     math.Round(equity*100) / 100,
		FreeMargin: math.Round(equity*100) / 100,
		Leverage:   int(trader.GetLeverageInCents() / 100),
	}, nil
}

func (c *Client) Symbol(ctx context.Context, symbol string) (broker.SymbolSpec, error) {
	if c.Connected() {
		if meta, err := c.ensureSymbolMeta(ctx, symbol); err == nil {
			contractSize := float64(meta.lotMult) / 100.0
			minLot := float64(meta.minVolume) / float64(meta.lotMult)
			maxLot := float64(meta.maxVolume) / float64(meta.lotMult)
			lotStep := float64(meta.stepVolume) / float64(meta.lotMult)
			if minLot <= 0 {
				minLot = 0.01
			}
			if maxLot <= 0 {
				maxLot = 100
			}
			if lotStep <= 0 {
				lotStep = 0.01
			}
			pipSize := math.Pow10(-meta.pipPos)
			valPerLot := contractSize
			// Kontrak internal runner mengharapkan ValuePerLot dalam ekuivalen USD
			// (ekuitas akun non-USD dikonversi ke USD di runner.calculateLot).
			if meta.quoteCur != "" && meta.quoteCur != "USD" && meta.quoteCur != "USDT" && meta.quoteCur != "USDC" {
				rateLookup := func(pair string) float64 {
					if r, rErr := c.CurrentPrice(ctx, pair); rErr == nil && r > 0 {
						return r
					}
					return 0
				}
				if factor, ok := symmatch.QuoteToAccountRate(meta.quoteCur, "USD", rateLookup); ok && factor > 0 {
					valPerLot = contractSize * factor
				}
			}
			return broker.SymbolSpec{
				Symbol:       normalizeBrokerSymbol(symbol),
				Digits:       meta.digits,
				PipSize:      pipSize,
				ValuePerLot:  valPerLot,
				MinLot:       minLot,
				MaxLot:       maxLot,
				LotStep:      lotStep,
				ContractSize: contractSize,
			}, nil
		}
	}

	norm := normalizeBrokerSymbol(symbol)
	spec, ok := defaultSpecs[norm]
	if !ok {
		return broker.SymbolSpec{}, fmt.Errorf("%w: simbol %s tidak dikenal", broker.ErrUnsupported, symbol)
	}
	return spec, nil
}

var defaultSpecs = map[string]broker.SymbolSpec{
	"EURUSD": {
		Symbol:       "EURUSD",
		Digits:       5,
		PipSize:      0.0001,
		ValuePerLot:  100000.0,
		MinLot:       0.01,
		MaxLot:       100.0,
		LotStep:      0.01,
		ContractSize: 100000.0,
	},
	"XAUUSD": {
		Symbol:       "XAUUSD",
		Digits:       2,
		PipSize:      0.01,
		ValuePerLot:  100.0,
		MinLot:       0.01,
		MaxLot:       100.0,
		LotStep:      0.01,
		ContractSize: 100.0,
	},
	"USTEC": {
		Symbol:       "USTEC",
		Digits:       2,
		PipSize:      1.0,
		ValuePerLot:  1.0,
		MinLot:       0.10,
		MaxLot:       50.0,
		LotStep:      0.10,
		ContractSize: 1.0,
	},
}

func (c *Client) CurrentPrice(ctx context.Context, symbol string) (float64, error) {
	q, err := c.Quote(ctx, symbol)
	if err != nil {
		return 0, err
	}
	return q.Mid(), nil
}

// Quote mengembalikan bid/ask real-time cTrader dari langganan ProtoOASpotEvent.
// Langganan hanya dibuka sekali per simbol dan di-cache di memori sehingga
// pemeriksaan slippage berikutnya selesai tanpa tambahan latensi jaringan.
func (c *Client) Quote(ctx context.Context, symbol string) (broker.Quote, error) {
	c.mu.Lock()
	sock := c.sock
	client := c.client
	authed := c.authed
	ctidAccID := c.ctidAccID
	c.mu.Unlock()

	if client == nil || !authed {
		return broker.Quote{}, broker.ErrNotConnected
	}

	symID, ok := c.resolveSymbolID(symbol)
	if !ok {
		return broker.Quote{}, fmt.Errorf("%w: simbol %s tidak ditemukan di cTrader", broker.ErrUnsupported, symbol)
	}

	c.mu.Lock()
	cached := c.spots[symID]
	alreadySub := c.subscribedSpots[symID]
	if alreadySub && (cached.Bid > 0 || cached.Ask > 0) {
		c.mu.Unlock()
		return cached, nil
	}
	waitCh := make(chan broker.Quote, 1)
	c.spotWaiters[symID] = append(c.spotWaiters[symID], waitCh)
	c.mu.Unlock()

	if !alreadySub {
		subTs := true
		cmdCtx, cancel := commandContext(ctx)
		_, err := ctrader.Command[*openapi.ProtoOASubscribeSpotsReq, *openapi.ProtoOASubscribeSpotsRes](
			cmdCtx,
			client,
			&openapi.ProtoOASubscribeSpotsReq{
				CtidTraderAccountId:      &ctidAccID,
				SymbolId:                 []int64{symID},
				SubscribeToSpotTimestamp: &subTs,
			},
		)
		cancel()
		if err != nil {
			c.removeSpotWaiter(symID, waitCh)
			c.handleCommandError(sock, err)
			return broker.Quote{}, fmt.Errorf("langganan spot cTrader gagal untuk %s: %w", symbol, err)
		}
		c.mu.Lock()
		c.subscribedSpots[symID] = true
		cached = c.spots[symID]
		c.mu.Unlock()
		if cached.Bid > 0 || cached.Ask > 0 {
			c.removeSpotWaiter(symID, waitCh)
			return cached, nil
		}
	}

	timer := time.NewTimer(2500 * time.Millisecond)
	defer timer.Stop()
	select {
	case q := <-waitCh:
		return q, nil
	case <-ctx.Done():
		c.removeSpotWaiter(symID, waitCh)
		return broker.Quote{}, ctx.Err()
	case <-timer.C:
		c.removeSpotWaiter(symID, waitCh)
		c.mu.Lock()
		fallback := c.spots[symID]
		c.mu.Unlock()
		if fallback.Bid > 0 || fallback.Ask > 0 {
			return fallback, nil
		}
		return broker.Quote{}, fmt.Errorf("kutipan spot cTrader untuk %s belum diterima", symbol)
	}
}

func (c *Client) removeSpotWaiter(symID int64, target chan broker.Quote) {
	c.mu.Lock()
	defer c.mu.Unlock()
	list := c.spotWaiters[symID]
	for i, ch := range list {
		if ch == target {
			c.spotWaiters[symID] = append(list[:i], list[i+1:]...)
			break
		}
	}
}

func (c *Client) OpenPosition(ctx context.Context, req broker.OpenRequest) (broker.OpenResult, error) {
	c.mu.Lock()
	sock := c.sock
	client := c.client
	authed := c.authed
	ctidAccID := c.ctidAccID
	c.mu.Unlock()

	if client == nil || !authed {
		return broker.OpenResult{}, broker.ErrNotConnected
	}

	meta, err := c.ensureSymbolMeta(ctx, req.Symbol)
	if err != nil {
		return broker.OpenResult{}, err
	}

	rawVolume := volumeForLots(req.Lots, meta)
	if rawVolume <= 0 {
		return broker.OpenResult{}, fmt.Errorf("%w: volume order cTrader tidak sah", broker.ErrUnsupported)
	}

	orderType := openapi.ProtoOAOrderType_MARKET
	tradeSide := openapi.ProtoOATradeSide_BUY
	if strings.ToUpper(req.Side) == "SELL" {
		tradeSide = openapi.ProtoOATradeSide_SELL
	}

	// ProtoOANewOrderReq tipe MARKET tidak menerima StopLoss/TakeProfit absolut
	// (ditolak Open API), dan Comment sengaja dikosongkan agar order multi-user
	// tidak membawa tanda pengenal bot yang seragam.
	symID := meta.id
	orderReq := &openapi.ProtoOANewOrderReq{
		CtidTraderAccountId: &ctidAccID,
		SymbolId:            &symID,
		OrderType:           &orderType,
		TradeSide:           &tradeSide,
		Volume:              &rawVolume,
	}

	cmdCtx, cancel := commandContext(ctx)
	respMsg, err := ctrader.Command[*openapi.ProtoOANewOrderReq, proto.Message](
		cmdCtx,
		client,
		orderReq,
	)
	cancel()
	if err != nil {
		c.handleCommandError(sock, err)
		return broker.OpenResult{}, fmt.Errorf("eksekusi order cTrader gagal: %w", err)
	}

	var execEvent *openapi.ProtoOAExecutionEvent
	switch v := respMsg.(type) {
	case *openapi.ProtoOAExecutionEvent:
		execEvent = v
	case *openapi.ProtoOAOrderErrorEvent:
		return broker.OpenResult{}, mapOrderError(v.GetErrorCode(), v.GetDescription())
	default:
		return broker.OpenResult{}, fmt.Errorf("cTrader respons tidak terduga: %T", respMsg)
	}

	posID := int64(0)
	execPrice := 0.0
	if execEvent.GetPosition() != nil {
		posID = execEvent.GetPosition().GetPositionId()
		execPrice = execEvent.GetPosition().GetPrice()
	} else if execEvent.GetDeal() != nil {
		posID = execEvent.GetDeal().GetPositionId()
		execPrice = execEvent.GetDeal().GetExecutionPrice()
	}

	if posID == 0 {
		return broker.OpenResult{}, fmt.Errorf("cTrader execution event tidak mengembalikan ID posisi (ErrorCode: %s)", execEvent.GetErrorCode())
	}

	// Pasang SL dan TP presisi segera setelah fill.
	if req.StopLoss > 0 || req.TakeProfit > 0 {
		pow := math.Pow10(meta.digits)
		roundPrice := func(p float64) float64 {
			return math.Round(p*pow) / pow
		}
		amendReq := &openapi.ProtoOAAmendPositionSLTPReq{
			CtidTraderAccountId: &ctidAccID,
			PositionId:          &posID,
		}
		if req.StopLoss > 0 {
			sl := roundPrice(req.StopLoss)
			amendReq.StopLoss = &sl
		}
		if req.TakeProfit > 0 {
			tp := roundPrice(req.TakeProfit)
			amendReq.TakeProfit = &tp
		}
		if err := sendAmendSLTPWithRetry(ctx, client, amendReq); err != nil {
			// Jangan kembalikan error agar posisi yang sudah terlanjur terbuka tetap
			// tercatat di DB; SL/TP tetap bisa diperbaiki/dipantau runner.
			_ = err
		}
	}

	executedLots := math.Round((float64(rawVolume)/float64(meta.lotMult))*100) / 100
	return broker.OpenResult{
		Ticket:        strconv.FormatInt(posID, 10),
		ExecutedPrice: execPrice,
		Lots:          executedLots,
		StopLoss:      req.StopLoss,
		TakeProfit:    req.TakeProfit,
	}, nil
}

func sendAmendSLTPWithRetry(ctx context.Context, client *ctrader.Client, req *openapi.ProtoOAAmendPositionSLTPReq) error {
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(150 * time.Millisecond):
			}
		}
		cmdCtx, cancel := commandContext(ctx)
		respMsg, err := ctrader.Command[*openapi.ProtoOAAmendPositionSLTPReq, proto.Message](cmdCtx, client, req)
		cancel()
		if err != nil {
			lastErr = err
			continue
		}
		if errEvent, ok := respMsg.(*openapi.ProtoOAOrderErrorEvent); ok {
			lastErr = fmt.Errorf("cTrader amend SL/TP ditolak [%s]: %s", errEvent.GetErrorCode(), errEvent.GetDescription())
			continue
		}
		return nil
	}
	return lastErr
}

func (c *Client) ListPositions(ctx context.Context) ([]broker.PositionState, error) {
	c.mu.Lock()
	sock := c.sock
	client := c.client
	authed := c.authed
	ctidAccID := c.ctidAccID
	c.mu.Unlock()

	if client == nil || !authed {
		return nil, broker.ErrNotConnected
	}

	cmdCtx, cancel := commandContext(ctx)
	defer cancel()
	res, err := ctrader.Command[*openapi.ProtoOAReconcileReq, *openapi.ProtoOAReconcileRes](
		cmdCtx,
		client,
		&openapi.ProtoOAReconcileReq{
			CtidTraderAccountId: &ctidAccID,
		},
	)
	if err != nil {
		c.handleCommandError(sock, err)
		return nil, fmt.Errorf("cTrader reconcile gagal: %w", err)
	}

	var list []broker.PositionState
	for _, p := range res.GetPosition() {
		symID := p.GetTradeData().GetSymbolId()
		c.mu.Lock()
		rawName := c.idToSym[symID]
		meta, hasMeta := c.symMeta[symID]
		spot := c.spots[symID]
		c.mu.Unlock()

		symName := normalizeBrokerSymbol(rawName)
		if symName == "" {
			symName = fmt.Sprintf("SYM_%d", symID)
		}
		if !hasMeta && rawName != "" {
			if loaded, loadErr := c.ensureSymbolMeta(ctx, rawName); loadErr == nil {
				meta = loaded
				hasMeta = true
			}
		}
		mult := int64(10000000)
		if hasMeta && meta.lotMult > 0 {
			mult = meta.lotMult
		}
		lots := math.Round((float64(p.GetTradeData().GetVolume())/float64(mult))*100) / 100

		side := "BUY"
		if p.GetTradeData().GetTradeSide() == openapi.ProtoOATradeSide_SELL {
			side = "SELL"
		}

		comment := ""
		if p.GetTradeData().Comment != nil {
			comment = *p.GetTradeData().Comment
		}

		curPrice := spot.Mid()
		list = append(list, broker.PositionState{
			Ticket:       strconv.FormatInt(p.GetPositionId(), 10),
			Symbol:       symName,
			Side:         side,
			Lots:         lots,
			OpenPrice:    p.GetPrice(),
			CurrentPrice: curPrice,
			StopLoss:     p.GetStopLoss(),
			TakeProfit:   p.GetTakeProfit(),
			Profit:       0,
			Comment:      comment,
		})
	}

	return list, nil
}

var _ broker.PositionManager = (*Client)(nil)

// ModifyPositionSLTP mengubah SL/TP posisi terbuka di cTrader.
// ProtoOAAmendPositionSLTPReq mengganti kedua level sekaligus, jadi bila salah
// satu nil kita ambil nilai aktifnya dari ListPositions agar tidak ikut terhapus.
func (c *Client) ModifyPositionSLTP(ctx context.Context, req broker.ModifySLTPRequest) error {
	c.mu.Lock()
	sock := c.sock
	client := c.client
	authed := c.authed
	ctidAccID := c.ctidAccID
	c.mu.Unlock()

	if client == nil || !authed {
		return broker.ErrNotConnected
	}

	posID, err := strconv.ParseInt(strings.TrimSpace(req.Ticket), 10, 64)
	if err != nil || posID <= 0 {
		return fmt.Errorf("%w: tiket cTrader tidak sah", broker.ErrPositionNotFound)
	}

	sl := req.StopLoss
	tp := req.TakeProfit
	if sl == nil || tp == nil {
		positions, listErr := c.ListPositions(ctx)
		if listErr != nil {
			return listErr
		}
		for _, p := range positions {
			if p.Ticket != req.Ticket {
				continue
			}
			if sl == nil && p.StopLoss > 0 {
				v := p.StopLoss
				sl = &v
			}
			if tp == nil && p.TakeProfit > 0 {
				v := p.TakeProfit
				tp = &v
			}
			break
		}
	}

	digits := 2
	if meta, metaErr := c.ensureSymbolMeta(ctx, req.Symbol); metaErr == nil && meta.digits > 0 {
		digits = meta.digits
	}
	pow := math.Pow10(digits)
	roundPrice := func(p float64) float64 {
		return math.Round(p*pow) / pow
	}

	amendReq := &openapi.ProtoOAAmendPositionSLTPReq{
		CtidTraderAccountId: &ctidAccID,
		PositionId:          &posID,
	}
	if sl != nil && *sl > 0 {
		v := roundPrice(*sl)
		amendReq.StopLoss = &v
	}
	if tp != nil && *tp > 0 {
		v := roundPrice(*tp)
		amendReq.TakeProfit = &v
	}

	if err := sendAmendSLTPWithRetry(ctx, client, amendReq); err != nil {
		if isTransportOrTimeoutError(err) {
			c.handleCommandError(sock, err)
		}
		return fmt.Errorf("ubah SL/TP cTrader gagal: %w", err)
	}
	return nil
}

// ClosePositionPartial menutup sebagian atau seluruh volume posisi cTrader.
func (c *Client) ClosePositionPartial(ctx context.Context, req broker.PartialCloseRequest) (broker.PartialCloseResult, error) {
	c.mu.Lock()
	sock := c.sock
	client := c.client
	authed := c.authed
	ctidAccID := c.ctidAccID
	c.mu.Unlock()

	if client == nil || !authed {
		return broker.PartialCloseResult{}, broker.ErrNotConnected
	}

	posID, err := strconv.ParseInt(strings.TrimSpace(req.Ticket), 10, 64)
	if err != nil || posID <= 0 {
		return broker.PartialCloseResult{}, fmt.Errorf("%w: tiket cTrader tidak sah", broker.ErrPositionNotFound)
	}

	lots := req.Lots
	fullClose := lots <= 0
	if fullClose {
		positions, listErr := c.ListPositions(ctx)
		if listErr != nil {
			return broker.PartialCloseResult{}, listErr
		}
		for _, p := range positions {
			if p.Ticket == req.Ticket {
				lots = p.Lots
				break
			}
		}
		if lots <= 0 {
			return broker.PartialCloseResult{}, broker.ErrPositionNotFound
		}
	}

	meta, err := c.ensureSymbolMeta(ctx, req.Symbol)
	if err != nil {
		return broker.PartialCloseResult{}, err
	}

	rawVolume := volumeForLots(lots, meta)
	if rawVolume <= 0 {
		return broker.PartialCloseResult{}, fmt.Errorf("%w: volume partial cTrader terlalu kecil", broker.ErrUnsupported)
	}

	closeReq := &openapi.ProtoOAClosePositionReq{
		CtidTraderAccountId: &ctidAccID,
		PositionId:          &posID,
		Volume:              &rawVolume,
	}
	cmdCtx, cancel := commandContext(ctx)
	respMsg, err := ctrader.Command[*openapi.ProtoOAClosePositionReq, proto.Message](cmdCtx, client, closeReq)
	cancel()
	if err != nil {
		c.handleCommandError(sock, err)
		return broker.PartialCloseResult{}, fmt.Errorf("tutup partial cTrader gagal: %w", err)
	}
	if errEvent, ok := respMsg.(*openapi.ProtoOAOrderErrorEvent); ok {
		return broker.PartialCloseResult{}, fmt.Errorf("cTrader close ditolak [%s]: %s", errEvent.GetErrorCode(), errEvent.GetDescription())
	}

	closedLots := math.Round((float64(rawVolume)/float64(meta.lotMult))*100) / 100
	return broker.PartialCloseResult{
		ClosedLots: closedLots,
		FullClosed: fullClose,
	}, nil
}

func (c *Client) ClosedSince(ctx context.Context, unixSeconds int64) ([]broker.ClosedPosition, error) {
	c.mu.Lock()
	sock := c.sock
	client := c.client
	authed := c.authed
	ctidAccID := c.ctidAccID
	c.mu.Unlock()

	if client == nil || !authed {
		return nil, broker.ErrNotConnected
	}

	fromTs := unixSeconds * 1000
	toTs := time.Now().UnixMilli()

	cmdCtx, cancel := commandContext(ctx)
	defer cancel()
	res, err := ctrader.Command[*openapi.ProtoOADealListReq, *openapi.ProtoOADealListRes](
		cmdCtx,
		client,
		&openapi.ProtoOADealListReq{
			CtidTraderAccountId: &ctidAccID,
			FromTimestamp:       &fromTs,
			ToTimestamp:         &toTs,
		},
	)
	if err != nil {
		c.handleCommandError(sock, err)
		return nil, fmt.Errorf("mengambil deal tertutup: %w", err)
	}

	var closed []broker.ClosedPosition
	for _, d := range res.GetDeal() {
		detail := d.GetClosePositionDetail()
		if detail == nil {
			continue
		}
		moneyDigits := detail.GetMoneyDigits()
		if moneyDigits == 0 {
			moneyDigits = 2
		}
		scale := math.Pow10(int(moneyDigits))
		netRaw := detail.GetGrossProfit() + detail.GetSwap() + detail.GetCommission() + detail.GetPnlConversionFee()
		netProfit := math.Round((float64(netRaw)/scale)*100) / 100

		closed = append(closed, broker.ClosedPosition{
			Ticket:    strconv.FormatInt(d.GetPositionId(), 10),
			ExitPrice: d.GetExecutionPrice(),
			Profit:    netProfit,
			Reason:    broker.CloseReasonOther,
			ClosedAt:  d.GetExecutionTimestamp() / 1000,
		})
	}

	return closed, nil
}
