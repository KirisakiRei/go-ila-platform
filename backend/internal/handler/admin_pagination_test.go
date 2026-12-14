package handler

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestParseAdminPagination(t *testing.T) {
	gin.SetMode(gin.TestMode)

	cases := []struct {
		name        string
		query       string
		wantPage    int
		wantPerPage int
	}{
		{"default tanpa param", "", 1, 20},
		{"nilai negatif dan nol", "?page=0&per_page=-5", 1, 20},
		{"clamp melebihi batas 100", "?page=2&per_page=500", 2, 100},
		{"nilai valid", "?page=3&per_page=25", 3, 25},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/admin/invoices"+tc.query, nil)

			got := parseAdminPagination(c)
			if got.Page != tc.wantPage || got.PerPage != tc.wantPerPage {
				t.Fatalf("parseAdminPagination(%q) = (page=%d, per_page=%d), want (%d, %d)",
					tc.query, got.Page, got.PerPage, tc.wantPage, tc.wantPerPage)
			}
		})
	}
}

func TestPaginateSlice(t *testing.T) {
	items := []int{1, 2, 3, 4, 5}
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodGet, "/?page=2&per_page=2", nil)
	q := parseAdminPagination(c)

	got, meta := paginateSlice(items, q)
	if len(got) != 2 || got[0] != 3 || got[1] != 4 {
		t.Fatalf("halaman 2 tidak sesuai: %v", got)
	}
	if meta.CurrentPage != 2 || meta.PerPage != 2 || meta.TotalItems != 5 || meta.TotalPages != 3 || !meta.HasMore {
		t.Fatalf("metadata pagination tidak sesuai: %+v", meta)
	}

	// Halaman melewati batas harus mengembalikan slice kosong non-nil.
	c2, _ := gin.CreateTestContext(httptest.NewRecorder())
	c2.Request = httptest.NewRequest(http.MethodGet, "/?page=9&per_page=2", nil)
	empty, meta2 := paginateSlice(items, parseAdminPagination(c2))
	if empty == nil || len(empty) != 0 || meta2.HasMore {
		t.Fatalf("halaman lewat batas seharusnya kosong non-nil: %v, %+v", empty, meta2)
	}
}
