package service

import (
	"errors"
	"testing"

	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

func TestResolveRiskBasis(t *testing.T) {
	t.Run("kosong default ke dynamic", func(t *testing.T) {
		basis, eq, err := resolveRiskBasis("", 0)
		if err != nil {
			t.Fatalf("err tidak terduga: %v", err)
		}
		if basis != model.RiskBasisDynamic || eq != 0 {
			t.Fatalf("got (%q, %v), want (dynamic, 0)", basis, eq)
		}
	})

	t.Run("initial_equity wajib > 0", func(t *testing.T) {
		_, _, err := resolveRiskBasis(model.RiskBasisInitialEquity, 0)
		if !errors.Is(err, apperror.ErrBadRequest) {
			t.Fatalf("err = %v, ingin ErrBadRequest", err)
		}
		_, _, err = resolveRiskBasis(model.RiskBasisInitialEquity, -50)
		if !errors.Is(err, apperror.ErrBadRequest) {
			t.Fatalf("err negatif = %v, ingin ErrBadRequest", err)
		}
	})

	t.Run("initial_equity valid membulatkan 2 desimal dan dynamic mempertahankan nilai lama", func(t *testing.T) {
		basis, eq, err := resolveRiskBasis("initial_equity", 1000.456)
		if err != nil || basis != model.RiskBasisInitialEquity || eq != 1000.46 {
			t.Fatalf("got (%q, %v, %v), want (initial_equity, 1000.46, nil)", basis, eq, err)
		}
		basis2, eq2, err2 := resolveRiskBasis("dynamic", 1000.46)
		if err2 != nil || basis2 != model.RiskBasisDynamic || eq2 != 1000.46 {
			t.Fatalf("dynamic harus menyimpan nilai lama untuk UX toggle, got (%q, %v, %v)", basis2, eq2, err2)
		}
	})
}
