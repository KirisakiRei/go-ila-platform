package main

import "testing"

func TestCompareSemver(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"1.2.0", "1.1.0", 1},
		{"v1.2.1", "1.2.0", 1},
		{"1.2.0", "1.2.0", 0},
		{"1.1.9", "1.2.0", -1},
		{"2.0.0", "1.9.9", 1},
		{"1.2.0-beta.1", "1.2.0", 0},
	}
	for _, tc := range cases {
		if got := compareSemver(tc.a, tc.b); got != tc.want {
			t.Errorf("compareSemver(%q, %q) = %d, want %d", tc.a, tc.b, got, tc.want)
		}
	}
}
