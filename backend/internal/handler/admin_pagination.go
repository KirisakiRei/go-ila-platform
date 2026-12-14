package handler

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/dto"
)

const (
	adminDefaultPerPage = 20
	adminMaxPerPage     = 100
)

// parseAdminPagination membaca parameter page dan per_page dengan batas aman
// sesuai aturan arsitektur: default 20, maksimum 100 baris per permintaan.
func parseAdminPagination(c *gin.Context) dto.PaginationQuery {
	page, _ := strconv.Atoi(c.Query("page"))
	if page < 1 {
		page = 1
	}
	perPage, _ := strconv.Atoi(c.Query("per_page"))
	if perPage < 1 {
		perPage = adminDefaultPerPage
	}
	if perPage > adminMaxPerPage {
		perPage = adminMaxPerPage
	}
	return dto.PaginationQuery{
		Page:    page,
		PerPage: perPage,
	}
}

// paginateSlice memotong daftar terfilter di memori (dipakai saat status
// dihitung dinamis seperti kupon dan kode kredit) dengan metadata standar.
func paginateSlice[T any](items []T, q dto.PaginationQuery) ([]T, dto.PaginationMeta) {
	total := int64(len(items))
	meta := dto.NewPaginationMeta(q, total)
	start := q.Offset()
	if start >= len(items) {
		return []T{}, meta
	}
	end := start + q.PerPage
	if end > len(items) {
		end = len(items)
	}
	return items[start:end], meta
}
