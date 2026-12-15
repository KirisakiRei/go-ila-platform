package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/dto"
	"ila/backend/internal/payment"
)

type stubBillingService struct {
	lastRail string
}

func (s *stubBillingService) Checkout(context.Context, string, dto.CheckoutRequest) (*dto.CheckoutResult, error) {
	return nil, nil
}
func (s *stubBillingService) HandleWebhook(context.Context, map[string]string, []byte) error {
	return nil
}
func (s *stubBillingService) HandleWebhookForRail(_ context.Context, rail string, _ map[string]string, _ []byte) error {
	s.lastRail = rail
	return nil
}
func (s *stubBillingService) Invoices(context.Context, string) ([]dto.InvoiceItem, error) {
	return nil, nil
}
func (s *stubBillingService) InvoiceByNumber(context.Context, string, string) (*dto.InvoiceItem, error) {
	return nil, nil
}
func (s *stubBillingService) CancelInvoice(context.Context, string, string) (*dto.InvoiceItem, error) {
	return nil, nil
}
func (s *stubBillingService) SyncInvoiceStatus(context.Context, string, string) (*dto.InvoiceItem, error) {
	return nil, nil
}
func (s *stubBillingService) PaymentMethods(context.Context, int64) ([]payment.PaymentMethodOption, error) {
	return nil, nil
}
func (s *stubBillingService) Subscription(context.Context, string) (*dto.SubscriptionItem, error) {
	return nil, nil
}
func (s *stubBillingService) ScheduleDowngrade(context.Context, string, string) (*dto.SubscriptionItem, error) {
	return nil, nil
}
func (s *stubBillingService) CancelScheduledDowngrade(context.Context, string) (*dto.SubscriptionItem, error) {
	return nil, nil
}
func (s *stubBillingService) RunGraceSweep(context.Context) (int, error) { return 0, nil }
func (s *stubBillingService) RedeemCredit(context.Context, string, string) (*dto.CreditSummary, error) {
	return nil, nil
}
func (s *stubBillingService) ActivatePlan(context.Context, string, string, time.Time, time.Time) error {
	return nil
}

func TestWebhookCryptoReturnsPlainOK(t *testing.T) {
	gin.SetMode(gin.TestMode)
	stub := &stubBillingService{}
	h := NewBillingHandler(stub)

	r := gin.New()
	r.POST("/api/v1/webhook/payment/crypto", h.WebhookCrypto)
	r.POST("/api/v1/webhook/payment/fiat", h.WebhookFiat)

	req := httptest.NewRequest(http.MethodPost, "/api/v1/webhook/payment/crypto", strings.NewReader(`{"status":"Paid"}`))
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status crypto webhook = %d, harap 200", rec.Code)
	}
	if rec.Body.String() != "ok" {
		t.Fatalf("body crypto webhook = %q, harap plain text \"ok\" untuk OxaPay", rec.Body.String())
	}
	if stub.lastRail != payment.RailCrypto {
		t.Fatalf("rail = %q, harap crypto", stub.lastRail)
	}

	reqFiat := httptest.NewRequest(http.MethodPost, "/api/v1/webhook/payment/fiat", strings.NewReader(`{}`))
	recFiat := httptest.NewRecorder()
	r.ServeHTTP(recFiat, reqFiat)
	if recFiat.Code != http.StatusOK || stub.lastRail != payment.RailFiat {
		t.Fatalf("fiat webhook gagal: code=%d rail=%s", recFiat.Code, stub.lastRail)
	}
}
