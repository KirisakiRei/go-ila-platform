package handler

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/middleware"
	"ila/backend/internal/runner"
	"ila/backend/internal/service"
	"ila/backend/pkg/httpx"
)

// TradingHandler menyajikan sinyal dan posisi untuk dashboard.
type TradingHandler struct {
	trading service.TradingService
}

// NewTradingHandler merangkai handler tampilan trading.
func NewTradingHandler(trading service.TradingService) *TradingHandler {
	return &TradingHandler{trading: trading}
}

// Signals menangani GET /api/v1/signals.
func (h *TradingHandler) Signals(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	query := service.SignalsQuery{
		Limit:      limit,
		Symbol:     strings.TrimSpace(c.Query("symbol")),
		FeedSource: strings.TrimSpace(c.Query("feed_source")),
		Strategy:   strings.TrimSpace(c.Query("strategy")),
		Htf:        strings.TrimSpace(c.Query("htf")),
		Ltf:        strings.TrimSpace(c.Query("ltf")),
	}
	if raw := strings.TrimSpace(c.Query("include_radar")); raw != "" {
		v := !strings.EqualFold(raw, "false") && raw != "0"
		query.IncludeRadar = &v
	}
	result, err := h.trading.SignalsFiltered(c.Request.Context(), middleware.CurrentUserID(c), query)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Daftar sinyal", result)
}

// SignalDetail menangani GET /api/v1/signals/:id.
func (h *TradingHandler) SignalDetail(c *gin.Context) {
	result, err := h.trading.SignalDetail(c.Request.Context(), middleware.CurrentUserID(c), c.Param("id"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Detail sinyal", result)
}

// SignalCandleSnapshot menangani GET /api/v1/signals/:id/candle-snapshot.
func (h *TradingHandler) SignalCandleSnapshot(c *gin.Context) {
	res, err := h.trading.SignalCandleSnapshot(c.Request.Context(), middleware.CurrentUserID(c), c.Param("id"))
	if err != nil {
		c.Error(err)
		return
	}
	if res != nil && res.Available {
		c.Header("Cache-Control", "private, max-age=86400")
	}
	httpx.OK(c, "Arsip candle sinyal", res)
}

// Positions menangani GET /api/v1/positions.
func (h *TradingHandler) Positions(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "100"))

	result, err := h.trading.Positions(c.Request.Context(), middleware.CurrentUserID(c), limit)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Daftar posisi", result)
}

// Journal menangani GET /api/v1/journal.
//
// Rentang bawaan 30 hari bila parameter hari kosong: cukup memuat banyak trade
// untuk menilai strategi tanpa membuat halaman berat.
func (h *TradingHandler) Journal(c *gin.Context) {
	hari, _ := strconv.Atoi(c.DefaultQuery("days", "30"))
	limitPositions, _ := strconv.Atoi(c.DefaultQuery("limit", "100"))
	limitSkipped, _ := strconv.Atoi(c.DefaultQuery("skipped_limit", "100"))
	skippedPage, _ := strconv.Atoi(c.DefaultQuery("skipped_page", "1"))

	query := service.JournalQuery{
		From:            parseDayParam(c.Query("from")),
		To:              parseDayParam(c.Query("to")),
		Hari:            hari,
		BrokerAccountID: c.Query("account_id"),
		Strategy:        c.Query("strategy"),
		Symbol:          c.Query("symbol"),
		EvalStatus:      c.Query("eval_status"),
		HTF:             c.Query("htf"),
		LTF:             c.Query("ltf"),
		LimitPositions:  limitPositions,
		LimitSkipped:    limitSkipped,
		HalamanSkipped:  skippedPage,
	}

	// To dari antarmuka berupa tanggal; jadikan eksklusif (awal hari berikutnya)
	// agar seluruh hari terakhir ikut terhitung.
	if !query.To.IsZero() {
		query.To = query.To.AddDate(0, 0, 1)
	}

	result, err := h.trading.Journal(c.Request.Context(), middleware.CurrentUserID(c), query)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Jurnal eksekusi", result)
}

// JournalPositionDetail menangani GET /api/v1/journal/positions/:id.
func (h *TradingHandler) JournalPositionDetail(c *gin.Context) {
	result, err := h.trading.JournalPositionDetail(c.Request.Context(), middleware.CurrentUserID(c), c.Param("id"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Detail posisi", result)
}

// JournalSkippedDetail menangani GET /api/v1/journal/skipped/:signalId.
func (h *TradingHandler) JournalSkippedDetail(c *gin.Context) {
	result, err := h.trading.JournalSkippedDetail(c.Request.Context(), middleware.CurrentUserID(c), c.Param("signalId"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Detail sinyal tidak tereksekusi", result)
}

// ExportPositions menangani GET /api/v1/positions/export.
// Rentang tanggal memakai zona hari akuntansi yang sama dengan Runner.
func (h *TradingHandler) ExportPositions(c *gin.Context) {
	from := parseDayParam(c.Query("from"))
	to := parseDayParam(c.Query("to"))
	if !from.IsZero() && !to.IsZero() && to.Before(from) {
		c.Error(httpx.WrapValidation("tanggal akhir harus setelah tanggal mulai"))
		return
	}

	result, err := h.trading.ExportPositions(c.Request.Context(), middleware.CurrentUserID(c), from, to)
	if err != nil {
		c.Error(err)
		return
	}
	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Disposition", `attachment; filename="`+result.Filename+`"`)
	c.Data(http.StatusOK, "text/csv; charset=utf-8", result.Content)
}

// parseDayParam membaca tanggal YYYY-MM-DD pada zona hari akuntansi.
// Nilai tak sah diabaikan agar ekspor tetap berjalan tanpa filter.
func parseDayParam(value string) time.Time {
	if value == "" {
		return time.Time{}
	}
	day, err := time.ParseInLocation("2006-01-02", value, runner.WIB)
	if err != nil {
		return time.Time{}
	}
	return day
}
