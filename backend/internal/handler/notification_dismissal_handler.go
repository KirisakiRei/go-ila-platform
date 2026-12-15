package handler

import (
	"github.com/gin-gonic/gin"

	"ila/backend/internal/dto"
	"ila/backend/internal/middleware"
	"ila/backend/internal/service"
	"ila/backend/pkg/httpx"
)

// NotificationDismissalHandler menangani sinkronisasi status notifikasi posisi lintas perangkat.
type NotificationDismissalHandler struct {
	svc service.NotificationDismissalService
}

// NewNotificationDismissalHandler membuat handler dismissal notifikasi.
func NewNotificationDismissalHandler(svc service.NotificationDismissalService) *NotificationDismissalHandler {
	return &NotificationDismissalHandler{svc: svc}
}

// ListDismissed menangani GET /api/v1/me/notifications/dismissed.
func (h *NotificationDismissalHandler) ListDismissed(c *gin.Context) {
	res, err := h.svc.ListDismissed(c.Request.Context(), middleware.CurrentUserID(c))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Status notifikasi", res)
}

// Dismiss menangani POST /api/v1/me/notifications/dismiss.
func (h *NotificationDismissalHandler) Dismiss(c *gin.Context) {
	var req dto.DismissNotificationsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.Dismiss(c.Request.Context(), middleware.CurrentUserID(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Notifikasi ditandai selesai", res)
}
