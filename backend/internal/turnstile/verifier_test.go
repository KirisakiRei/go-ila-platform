package turnstile

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestVerifier_DisabledWhenEmptySecret(t *testing.T) {
	v := NewVerifier("")
	if v.Enabled() {
		t.Fatal("verifier dengan secret kosong harus nonaktif")
	}
	if err := v.Verify(context.Background(), "", "127.0.0.1"); err != nil {
		t.Fatalf("verifier nonaktif tidak boleh menolak: %v", err)
	}
}

func TestVerifier_SuccessAndFailure(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		ok := r.FormValue("secret") == "sec-123" && r.FormValue("response") == "tok-valid"
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(siteVerifyResponse{Success: ok})
	}))
	defer srv.Close()

	v := NewVerifierWithEndpoint("sec-123", srv.URL, srv.Client())
	if !v.Enabled() {
		t.Fatal("verifier harus aktif")
	}
	if err := v.Verify(context.Background(), "tok-valid", "1.2.3.4"); err != nil {
		t.Fatalf("token valid ditolak: %v", err)
	}
	if err := v.Verify(context.Background(), "tok-bad", "1.2.3.4"); !errors.Is(err, ErrVerificationFailed) {
		t.Fatalf("token tidak valid harus ErrVerificationFailed, dapat %v", err)
	}
	if err := v.Verify(context.Background(), "", "1.2.3.4"); !errors.Is(err, ErrVerificationFailed) {
		t.Fatalf("token kosong harus ErrVerificationFailed, dapat %v", err)
	}
}
