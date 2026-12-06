package broker

import (
	"testing"
	"unicode"
)

func TestShortClientOrderID(t *testing.T) {
	raw := "550e8400-e29b-41d4-a716-446655440000:acct-12345678-90ab-cdef:entry"

	got1 := ShortClientOrderID("ila", raw)
	got2 := ShortClientOrderID("ila", raw)
	if got1 != got2 {
		t.Fatalf("ShortClientOrderID tidak deterministik: %q vs %q", got1, got2)
	}
	if len(got1) > 31 {
		t.Fatalf("panjang = %d (%q), maksimal 31 karakter", len(got1), got1)
	}
	for _, r := range got1 {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) {
			t.Fatalf("karakter non-alfanumerik %q dalam %q", r, got1)
		}
	}

	// Prefix kosong fallback ke "ila", prefix > 8 dipotong.
	if emptyPref := ShortClientOrderID("", raw); len(emptyPref) > 31 || emptyPref[:3] != "ila" {
		t.Fatalf("prefix kosong = %q, ingin berawalan 'ila' dan <=31 char", emptyPref)
	}
	if longPref := ShortClientOrderID("prefixterlalupanjang", raw); len(longPref) > 31 {
		t.Fatalf("prefix panjang = %q (len %d), ingin <=31 char", longPref, len(longPref))
	}

	// Input berbeda menghasilkan ID berbeda.
	other := ShortClientOrderID("ila", raw+"-other")
	if other == got1 {
		t.Fatalf("input berbeda tidak boleh menghasilkan ID sama: %q", other)
	}
}
