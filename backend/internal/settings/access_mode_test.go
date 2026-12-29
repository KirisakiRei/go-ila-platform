package settings

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/config"
)

func TestEffectiveAccessModeAutoLaunch(t *testing.T) {
	launch := "2027-01-01T00:00:00+07:00"
	launchTime, err := time.Parse(time.RFC3339, launch)
	if err != nil {
		t.Fatal(err)
	}

	svc := NewService(
		storeTetap{nilai: map[string]string{
			KeyAccessMode: AccessModePreRegister,
			KeyLaunchAt:   launch,
		}},
		EnvFromConfig(&config.Config{InviteOnly: true}),
	)

	// 1 detik sebelum 1 Jan 2027 00:00 WIB -> masih pre_register
	if got := svc.EffectiveAccessModeAt(context.Background(), launchTime.Add(-time.Second)); got != AccessModePreRegister {
		t.Fatalf("sebelum launch = %q, ingin %q", got, AccessModePreRegister)
	}

	// Tepat 1 Jan 2027 00:00 WIB -> otomatis open
	if got := svc.EffectiveAccessModeAt(context.Background(), launchTime); got != AccessModeOpen {
		t.Fatalf("tepat saat launch = %q, ingin %q", got, AccessModeOpen)
	}

	// Setelah launch -> tetap open
	if got := svc.EffectiveAccessModeAt(context.Background(), launchTime.Add(24*time.Hour)); got != AccessModeOpen {
		t.Fatalf("setelah launch = %q, ingin %q", got, AccessModeOpen)
	}
}

func TestEffectiveAccessModeFallbackInviteOnly(t *testing.T) {
	// Tanpa override ACCESS_MODE, override lama INVITE_ONLY tetap menang.
	svcOpen := NewService(
		storeTetap{nilai: map[string]string{KeyInviteOnly: "false"}},
		EnvFromConfig(&config.Config{InviteOnly: true}),
	)
	if got := svcOpen.EffectiveAccessMode(context.Background()); got != AccessModeOpen {
		t.Fatalf("INVITE_ONLY=false -> %q, ingin %q", got, AccessModeOpen)
	}

	svcClosed := NewService(
		storeTetap{nilai: map[string]string{}},
		EnvFromConfig(&config.Config{InviteOnly: true}),
	)
	if got := svcClosed.EffectiveAccessMode(context.Background()); got != AccessModeInviteOnly {
		t.Fatalf("default fail-closed -> %q, ingin %q", got, AccessModeInviteOnly)
	}
}

func TestValidateAccessModeDanLaunchAt(t *testing.T) {
	if err := Validate(KeyAccessMode, "pre_register"); err != nil {
		t.Fatalf("pre_register harus valid: %v", err)
	}
	if err := Validate(KeyAccessMode, "ngawur"); err == nil {
		t.Fatal("nilai ACCESS_MODE tidak dikenal harus ditolak")
	}
	if err := Validate(KeyLaunchAt, "2027-01-01T00:00:00+07:00"); err != nil {
		t.Fatalf("RFC3339 harus valid: %v", err)
	}
	if err := Validate(KeyLaunchAt, "besok"); err == nil {
		t.Fatal("LAUNCH_AT bukan RFC3339 harus ditolak")
	}
	if err := Validate(KeyBillingHideUntilDaysLeft, "3"); err != nil {
		t.Fatalf("BILLING_HIDE_UNTIL_DAYS_LEFT=3 harus valid: %v", err)
	}
	if err := Validate(KeyBillingHideUntilDaysLeft, "0"); err != nil {
		t.Fatalf("BILLING_HIDE_UNTIL_DAYS_LEFT=0 harus valid: %v", err)
	}
	if err := Validate(KeyBillingHideUntilDaysLeft, "32"); err == nil {
		t.Fatal("BILLING_HIDE_UNTIL_DAYS_LEFT=32 harus ditolak")
	}
	if err := Validate(KeyLaunchPromoCouponCode, "OPENJAN2027"); err != nil {
		t.Fatalf("LAUNCH_PROMO_COUPON_CODE harus valid: %v", err)
	}
}

func TestBillingHideAndLaunchPromoHelpers(t *testing.T) {
	svc := NewService(
		storeTetap{nilai: map[string]string{
			KeyBillingHideUntilDaysLeft: "3",
			KeyLaunchPromoCouponCode:    " openjan2027 ",
		}},
		EnvFromConfig(&config.Config{}),
	)
	if got := svc.BillingHideUntilDaysLeft(context.Background()); got != 3 {
		t.Fatalf("BillingHideUntilDaysLeft = %d, ingin 3", got)
	}
	if got := svc.LaunchPromoCouponCode(context.Background()); got != "OPENJAN2027" {
		t.Fatalf("LaunchPromoCouponCode = %q, ingin OPENJAN2027", got)
	}

	svcOff := NewService(
		storeTetap{nilai: map[string]string{
			KeyBillingHideUntilDaysLeft: "0",
			KeyLaunchPromoCouponCode:    "OFF",
		}},
		EnvFromConfig(&config.Config{}),
	)
	if got := svcOff.BillingHideUntilDaysLeft(context.Background()); got != 0 {
		t.Fatalf("BillingHideUntilDaysLeft = %d, ingin 0", got)
	}
	if got := svcOff.LaunchPromoCouponCode(context.Background()); got != "" {
		t.Fatalf("LaunchPromoCouponCode OFF = %q, ingin kosong", got)
	}
}
