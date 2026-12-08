package service

import (
	"context"
	"errors"
	"testing"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

func TestUpdateTradeManagementValidationAndSync(t *testing.T) {
	ctx := context.Background()
	user := newTestUser(model.TierPlus)
	svc, repo, _ := newTestAccountService(t, user, &fakeStrategies{})

	acct := &model.BrokerAccount{
		Base:        model.Base{ID: "acc-tm"},
		UserID:      user.ID,
		BrokerType:  "matchtrader",
		Label:       "Prop 1",
		Mode:        "auto",
		RiskMode:    model.RiskModePercent,
		RiskPercent: 0.5,
		IsActive:    true,
	}
	repo.accounts[acct.ID] = acct

	// 1. Valid custom 5R + multi-step SL & partial close.
	rr5 := 5.0
	slRules := []model.SLMoveRule{
		{TriggerR: 1.0, MoveSLToR: 0.0},
		{TriggerR: 2.0, MoveSLToR: 1.0},
		{TriggerR: 3.5, MoveSLToR: 2.0},
	}
	partialRules := []model.PartialCloseRule{
		{TriggerR: 1.5, Percent: 30},
		{TriggerR: 3.0, Percent: 40},
	}
	res, err := svc.Update(ctx, user.ID, acct.ID, dto.UpdateAccountRequest{
		TargetRR:     &rr5,
		SLRules:      &slRules,
		PartialRules: &partialRules,
	})
	if err != nil {
		t.Fatalf("valid update failed: %v", err)
	}
	if res.TargetRR == nil || *res.TargetRR != 5.0 {
		t.Fatalf("TargetRR = %v, want 5.0", res.TargetRR)
	}
	if len(res.SLRules) != 3 || len(res.PartialRules) != 2 {
		t.Fatalf("rules mismatch: sl=%d partial=%d", len(res.SLRules), len(res.PartialRules))
	}
	if !res.BreakevenEnabled || res.BreakevenTriggerR != 1.0 || !res.PartialCloseEnabled || res.PartialClosePercent != 30 {
		t.Fatalf("legacy fields not synced: %+v", res)
	}

	// 2. Reject TargetRR > 6.0 and < 1.0.
	rrBadHigh := 6.5
	if _, err := svc.Update(ctx, user.ID, acct.ID, dto.UpdateAccountRequest{TargetRR: &rrBadHigh}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("expected ErrBadRequest for 6.5R, got %v", err)
	}
	rrBadLow := 0.5
	if _, err := svc.Update(ctx, user.ID, acct.ID, dto.UpdateAccountRequest{TargetRR: &rrBadLow}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("expected ErrBadRequest for 0.5R, got %v", err)
	}

	// 3. Reject lowering TargetRR below existing rule trigger.
	rr2 := 2.0
	if _, err := svc.Update(ctx, user.ID, acct.ID, dto.UpdateAccountRequest{TargetRR: &rr2}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("expected ErrBadRequest when lowering TargetRR below existing 3.5R trigger, got %v", err)
	}

	// 4. Reject non-increasing SL move_sl_to_r and move_sl_to_r too close to trigger.
	badSL := []model.SLMoveRule{
		{TriggerR: 1.0, MoveSLToR: 0.5},
		{TriggerR: 2.0, MoveSLToR: 0.5},
	}
	if _, err := svc.Update(ctx, user.ID, acct.ID, dto.UpdateAccountRequest{SLRules: &badSL}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("expected ErrBadRequest for non-increasing move_sl_to_r, got %v", err)
	}
	badGap := []model.SLMoveRule{{TriggerR: 1.0, MoveSLToR: 0.9}}
	if _, err := svc.Update(ctx, user.ID, acct.ID, dto.UpdateAccountRequest{SLRules: &badGap}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("expected ErrBadRequest for tiny gap, got %v", err)
	}

	// 5. Reject total partial > 90%.
	badPartial := []model.PartialCloseRule{
		{TriggerR: 1.0, Percent: 50},
		{TriggerR: 2.0, Percent: 45},
	}
	if _, err := svc.Update(ctx, user.ID, acct.ID, dto.UpdateAccountRequest{PartialRules: &badPartial}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("expected ErrBadRequest for total partial 95%%, got %v", err)
	}

	// 6. Reset TargetRR to Follow Signal (0) along with clearing rules.
	rrZero := 0.0
	emptySL := []model.SLMoveRule{}
	emptyPartial := []model.PartialCloseRule{}
	res2, err := svc.Update(ctx, user.ID, acct.ID, dto.UpdateAccountRequest{
		TargetRR:     &rrZero,
		SLRules:      &emptySL,
		PartialRules: &emptyPartial,
	})
	if err != nil {
		t.Fatalf("reset to follow signal failed: %v", err)
	}
	if res2.TargetRR != nil {
		t.Fatalf("expected TargetRR nil after reset, got %v", *res2.TargetRR)
	}
	if res2.BreakevenEnabled || res2.PartialCloseEnabled || len(res2.SLRules) != 0 || len(res2.PartialRules) != 0 {
		t.Fatalf("expected all rules disabled, got %+v", res2)
	}
}
