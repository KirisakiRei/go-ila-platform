package service

import (
	"context"
	"errors"
	"testing"

	"ila/backend/internal/dto"
	"ila/backend/internal/payment"
)

// gateTetap mengembalikan status invite only sesuai nilai boolean untuk tes.
type gateTetap bool

func (g gateTetap) InviteOnly(context.Context) bool { return bool(g) }

// TestBillingTetapTerbukaBagiUserLoginSaatInviteOnly memastikan pemisahan
// gerbang Plan 37: INVITE_ONLY hanya menutup pendaftaran publik, sedangkan
// user yang sudah login tetap dapat mengakses checkout, kredit, dan metode bayar.
func TestBillingTetapTerbukaBagiUserLoginSaatInviteOnly(t *testing.T) {
	store := newFakeBillingStore()
	svc := newTestBilling(store, payment.NewManual())
	SetBillingAccessGate(svc, gateTetap(true))

	_, err := svc.Checkout(context.Background(), "user-1", dto.CheckoutRequest{PlanCode: "basic"})
	if errors.Is(err, ErrInviteOnly) {
		t.Fatal("user yang sudah login tidak boleh diblokir ErrInviteOnly saat checkout")
	}

	if _, err := svc.RedeemCredit(context.Background(), "user-1", "HEMAT10"); errors.Is(err, ErrInviteOnly) {
		t.Fatal("user yang sudah login tidak boleh diblokir ErrInviteOnly saat redeem kredit")
	}

	methods, err := svc.PaymentMethods(context.Background(), 300)
	if err != nil {
		t.Fatalf("PaymentMethods gagal: %v", err)
	}
	if methods == nil {
		t.Fatal("PaymentMethods mengembalikan nil")
	}
}
