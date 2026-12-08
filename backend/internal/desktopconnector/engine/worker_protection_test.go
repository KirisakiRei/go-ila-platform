package engine

import (
	"testing"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
)

func TestResolveConnectorProtection(t *testing.T) {
	t.Run("prefers multi-step arrays when provided", func(t *testing.T) {
		sl, pc := resolveConnectorProtection(dto.ConnectorProtectionPayload{
			BreakevenEnabled:     true,
			BreakevenTriggerR:    1.0,
			PartialCloseEnabled:  true,
			PartialClosePercent:  50,
			PartialCloseTriggerR: 1.0,
			SLRules: []model.SLMoveRule{
				{TriggerR: 1.0, MoveSLToR: 0},
				{TriggerR: 2.0, MoveSLToR: 1.0},
			},
			PartialRules: []model.PartialCloseRule{
				{TriggerR: 1.5, Percent: 30},
				{TriggerR: 3.0, Percent: 40},
			},
		})
		if len(sl) != 2 || sl[1].MoveSLToR != 1.0 {
			t.Fatalf("sl = %+v, want 2 steps", sl)
		}
		if len(pc) != 2 || pc[0].Percent != 30 {
			t.Fatalf("pc = %+v, want 2 steps", pc)
		}
	})

	t.Run("falls back to legacy BE and partial fields", func(t *testing.T) {
		sl, pc := resolveConnectorProtection(dto.ConnectorProtectionPayload{
			BreakevenEnabled:     true,
			BreakevenTriggerR:    1.25,
			PartialCloseEnabled:  true,
			PartialClosePercent:  40,
			PartialCloseTriggerR: 1.5,
		})
		if len(sl) != 1 || sl[0].TriggerR != 1.25 || sl[0].MoveSLToR != 0 {
			t.Fatalf("legacy sl = %+v", sl)
		}
		if len(pc) != 1 || pc[0].TriggerR != 1.5 || pc[0].Percent != 40 {
			t.Fatalf("legacy pc = %+v", pc)
		}
	})
}
