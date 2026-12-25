package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/authz"
	"ila/backend/internal/middleware"
)

// AdminGuard membuat penjaga permission sekaligus mencatat deklarasinya.
// Didefinisikan sebagai tipe agar router dan handler memakai bentuk yang sama.
type AdminGuard func(method, path, permission string) gin.HandlerFunc

// Register memasang seluruh route manajemen pelanggan.
// Setiap route mendeklarasikan permission miliknya tepat di barisnya.
func (h *AdminUserHandler) Register(g *gin.RouterGroup, guard AdminGuard) {
	// Daftar dan profil: tingkat 1, tanpa saldo dan tanpa kredensial.
	g.GET("/users", guard(http.MethodGet, "/users", authz.UserView), h.List)
	g.POST("/users", guard(http.MethodPost, "/users", authz.UserEdit), h.Create)
	g.GET("/users/:id", guard(http.MethodGet, "/users/:id", authz.UserView), h.Detail)
	g.GET("/users/:id/accounts", guard(http.MethodGet, "/users/:id/accounts", authz.AccountView), h.Accounts)
	g.GET("/users/:id/watchlist", guard(http.MethodGet, "/users/:id/watchlist", authz.AccountView), h.Watchlist)
	// Saldo adalah pintu terpisah: hanya admin ber-account.balance yang boleh,
	// dan setiap pembacaan dicatat sebagai baca sensitif.
	g.GET("/users/:id/account-balances", guard(http.MethodGet, "/users/:id/account-balances", authz.AccountBalance), h.Balances)
	g.GET("/users/:id/legal", guard(http.MethodGet, "/users/:id/legal", authz.UserLegal), h.Legal)
	g.GET("/users/:id/notes", guard(http.MethodGet, "/users/:id/notes", authz.UserView), h.Notes)
	g.POST("/users/:id/notes", guard(http.MethodPost, "/users/:id/notes", authz.UserEdit), h.AddNote)

	// Riwayat posisi & sinyal/eksekusi: baca sensitif, dicatat setiap kali dibuka.
	g.GET("/users/:id/positions", guard(http.MethodGet, "/users/:id/positions", authz.TradeView), h.Positions)
	g.GET("/users/:id/trading-events", guard(http.MethodGet, "/users/:id/trading-events", authz.TradeView), h.TradingEvents)
	// Ekspor riwayat posisi satu pelanggan: baca sensitif + berkas CSV.
	g.GET("/users/:id/positions-export", guard(http.MethodGet, "/users/:id/positions-export", authz.TradeExport), h.ExportPositions)

	g.POST("/users/:id/suspend", guard(http.MethodPost, "/users/:id/suspend", authz.UserSuspend), h.Suspend)
	g.POST("/users/:id/unsuspend", guard(http.MethodPost, "/users/:id/unsuspend", authz.UserSuspend), h.Unsuspend)
	g.POST("/users/:id/ban", guard(http.MethodPost, "/users/:id/ban", authz.UserBan), h.Ban)
	g.POST("/users/:id/unban", guard(http.MethodPost, "/users/:id/unban", authz.UserBan), h.Unban)
	g.POST("/users/:id/delete", guard(http.MethodPost, "/users/:id/delete", authz.UserDelete), h.Delete)
	g.PATCH("/users/:id/tier", guard(http.MethodPatch, "/users/:id/tier", authz.UserTier), h.ChangeTier)
	g.PATCH("/users/:id/invite-access", guard(http.MethodPatch, "/users/:id/invite-access", authz.UserTier), h.SetInviteAccess)

	// Akun broker: pembekuan, label, dan penghapusan. Menutup posisi atau
	// mengambil alih kredensial bukan kewenangan admin.
	g.POST("/accounts/:id/freeze", guard(http.MethodPost, "/accounts/:id/freeze", authz.AccountFreeze), h.FreezeAccount)
	g.POST("/accounts/:id/unfreeze", guard(http.MethodPost, "/accounts/:id/unfreeze", authz.AccountFreeze), h.UnfreezeAccount)
	// Label bersifat kosmetik; mode, risiko, dan kredensial tetap milik user.
	g.PATCH("/accounts/:id/label", guard(http.MethodPatch, "/accounts/:id/label", authz.AccountEdit), h.UpdateAccountLabel)
	g.DELETE("/accounts/:id", guard(http.MethodDelete, "/accounts/:id", authz.AccountDelete), h.DeleteAccount)

	// Ekspor daftar pelanggan: dibatasi 10.000 baris dan selalu diaudit.
	g.GET("/users-export", guard(http.MethodGet, "/users-export", authz.UserExport), h.Export)
}

var _ = middleware.RequirePermission
