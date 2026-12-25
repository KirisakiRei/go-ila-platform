package email

import (
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"time"

	"ila/backend/internal/model"
)

// OutboxStore adalah kebutuhan antrean surel oleh worker.
type OutboxStore interface {
	Pending(ctx context.Context, limit int) ([]model.EmailOutbox, error)
	MarkSent(ctx context.Context, id string) error
	MarkFailed(ctx context.Context, id string, reason string, retryAt time.Time, final bool) error
	// TokenFor mengambil token mentah sekali pakai milik satu baris antrean.
	TokenFor(outboxID string) (string, bool)
}

// MaxAttempts membatasi percobaan sebelum pesan dianggap gagal permanen.
// Pesan yang gagal tetap tersimpan agar bisa diperiksa operator.
const MaxAttempts = 5

// RetryDelay adalah jeda antarpercobaan; cukup longgar agar tidak membanjiri SMTP.
const RetryDelay = 5 * time.Minute

// Worker mengirim antrean surel secara berkala atau segera saat dibangunkan.
type Worker struct {
	store  OutboxStore
	sender Sender
	logger *slog.Logger
	now    func() time.Time
	wake   chan struct{}
}

// NewWorker merangkai pengirim antrean.
func NewWorker(store OutboxStore, sender Sender, logger *slog.Logger) *Worker {
	return &Worker{
		store:  store,
		sender: sender,
		logger: logger,
		now:    func() time.Time { return time.Now().UTC() },
		wake:   make(chan struct{}, 1),
	}
}

// Wake meminta worker segera mengirim antrean tanpa menunggu interval berikutnya.
func (w *Worker) Wake() {
	if w == nil || w.wake == nil {
		return
	}
	select {
	case w.wake <- struct{}{}:
	default:
	}
}

// Run mengirim antrean tiap interval atau segera saat Wake dipanggil.
func (w *Worker) Run(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 30 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-w.wake:
			w.Drain(ctx)
		case <-ticker.C:
			w.Drain(ctx)
		}
	}
}

// Drain mengirim seluruh pesan yang siap, satu per satu.
// Kegagalan satu pesan tidak menghentikan pesan lain.
func (w *Worker) Drain(ctx context.Context) {
	rows, err := w.store.Pending(ctx, 20)
	if err != nil {
		w.logger.Error("membaca antrean surel gagal", "error", err.Error())
		return
	}

	for _, row := range rows {
		if ctx.Err() != nil {
			return
		}
		msg, err := Render(row, w.store)
		if err != nil {
			// Pesan yang tidak bisa dirender tidak akan pernah berhasil:
			// langsung ditandai gagal agar tidak berputar.
			_ = w.store.MarkFailed(ctx, row.ID, err.Error(), w.now(), true)
			continue
		}
		if err := w.sender.Send(ctx, msg); err != nil {
			final := row.Attempts+1 >= MaxAttempts
			if markErr := w.store.MarkFailed(ctx, row.ID, err.Error(), w.now().Add(RetryDelay), final); markErr != nil {
				w.logger.Error("menandai surel gagal", "error", markErr.Error())
			}
			w.logger.Warn("pengiriman surel gagal",
				"template", row.Template, "attempt", row.Attempts+1, "final", final, "error", err.Error())
			continue
		}
		if err := w.store.MarkSent(ctx, row.ID); err != nil {
			w.logger.Error("menandai surel terkirim", "error", err.Error())
		}
	}
}

// Render menyusun judul dan isi berdasarkan template.
// Data yang tidak dikenal menghasilkan kesalahan, bukan surel kosong.
//
// Tautan dibentuk di sini dari token yang dititipkan di memori, bukan dibaca
// dari kolom payload, sehingga token tidak pernah tersimpan di basis data.
func Render(row model.EmailOutbox, tokens TokenSource) (Message, error) {
	var payload struct {
		TokenID string `json:"token_id"`
		Name    string `json:"name"`
		Link    string `json:"link"`
	}
	if err := json.Unmarshal([]byte(row.Payload), &payload); err != nil {
		return Message{}, err
	}
	name := strings.TrimSpace(payload.Name)
	if name == "" {
		name = "Trader"
	}

	if row.Template == "register_otp" {
		if tokens == nil {
			return Message{}, errTokenGone
		}
		rawCode, ok := tokens.TokenFor(row.ID)
		if !ok || strings.TrimSpace(rawCode) == "" {
			return Message{}, errTokenGone
		}
		return Message{
			To:      row.ToEmail,
			Subject: "Your Imaginary Liquidity verification code",
			Body: "Your verification code: " + rawCode + "\n\n" +
				"Enter this 6-digit code on the registration page to continue creating your ILA Platform account.\n" +
				"This code expires in 10 minutes. Never share this code with anyone.\n",
			HTML: renderOTPHTML(emailOTPLayoutData{
				Preheader: "Enter your 6-digit verification code to continue creating your ILA Platform account.",
				Eyebrow:   "Account Verification",
				Heading:   "Verify your email address",
				Intro:     "Enter the 6-digit verification code below to continue creating your ILA Platform account.",
				Code:      rawCode,
				Highlight: "This code expires in 10 minutes. Never share this code with anyone.",
				Footnote:  "If you did not request this code, you can safely ignore this email.",
			}),
		}, nil
	}

	link := payload.Link
	if link == "" && tokens != nil {
		raw, ok := tokens.TokenFor(row.ID)
		if !ok {
			// Token sudah hangus atau proses pernah berhenti: kirim ulang
			// lebih aman daripada mengirim tautan rusak.
			return Message{}, errTokenGone
		}
		link = LinkFor(row.Template, raw)
	}

	switch row.Template {
	case "reset_password":
		return Message{
			To:      row.ToEmail,
			Subject: "Reset your Imaginary Liquidity password",
			Body: "Hi " + name + ",\n\n" +
				"We received a request to reset the password for your Imaginary Liquidity account.\n" +
				"Open the link below within the next 30 minutes:\n\n" +
				link + "\n\n" +
				"Once your password is updated, all active sessions will be signed out automatically.\n" +
				"If you did not request a password reset, you can safely ignore this email.\n",
			HTML: renderHTML(emailLayoutData{
				Preheader:   "Use this link to reset your Imaginary Liquidity account password (valid for 30 minutes).",
				Eyebrow:     "Account Security",
				Heading:     "Reset your password",
				Greeting:    "Hi " + name + ",",
				Intro:       "We received a request to reset the password for your Imaginary Liquidity account. Click the button below to choose a new password.",
				ButtonLabel: "Reset Password",
				Link:        link,
				Highlight:   "This link expires in 30 minutes. After your password is changed, all signed-in devices will be logged out automatically.",
				Footnote:    "If you did not request this change, you can safely ignore this email — your password will remain unchanged.",
			}),
		}, nil
	case "verify_email":
		return Message{
			To:      row.ToEmail,
			Subject: "Verify your Imaginary Liquidity email address",
			Body: "Hi " + name + ",\n\n" +
				"Confirm your email address by opening the link below:\n\n" +
				link + "\n\n" +
				"This link expires in 24 hours. Until your email is verified, broker connections, " +
				"trials, and billing remain unavailable.\n",
			HTML: renderHTML(emailLayoutData{
				Preheader:   "Confirm your email address to activate full access to Imaginary Liquidity.",
				Eyebrow:     "Email Verification",
				Heading:     "Confirm your email address",
				Greeting:    "Hi " + name + ",",
				Intro:       "One quick step to confirm this email address belongs to you and unlock full dashboard access.",
				ButtonLabel: "Verify Email",
				Link:        link,
				Highlight:   "This verification link expires in 24 hours.",
				Footnote:    "This email was sent automatically for a new account registration on Imaginary Liquidity.",
			}),
		}, nil
	case "invite_approved":
		return Message{
			To:      row.ToEmail,
			Subject: "Your Imaginary Liquidity invitation is ready",
			Body: "Hi " + name + ",\n\n" +
				"Your access request to Imaginary Liquidity has been approved.\n" +
				"Use the personal invitation link below to create your account:\n\n" +
				link + "\n\n" +
				"This link is single-use and locked to this email address.\n" +
				"If the link expires, please contact our support team.\n",
			HTML: renderHTML(emailLayoutData{
				Preheader:   "Your access request has been approved — open your personal Imaginary Liquidity invitation link.",
				Eyebrow:     "Invitation Approved",
				Heading:     "Welcome to Imaginary Liquidity",
				Greeting:    "Hi " + name + ",",
				Intro:       "Your access request has been reviewed and approved. Use the personal invitation link below to complete your account setup.",
				ButtonLabel: "Create Account with Invitation",
				Link:        link,
				Highlight:   "This link is single-use and locked to this email address. Please do not share it with anyone.",
				Footnote:    "Trading derivatives involves significant risk of capital loss. Imaginary Liquidity provides analysis and execution tooling, not financial advice.",
			}),
		}, nil
	default:
		return Message{}, errUnknownTemplate
	}
}

// TokenSource menyediakan token mentah sekali pakai per baris antrean.
type TokenSource interface {
	TokenFor(outboxID string) (string, bool)
}

// LinkFor menyusun tautan bertoken untuk template tertentu.
func LinkFor(template, rawToken string) string {
	switch template {
	case "reset_password":
		return PublicBaseURL + "/reset-password?token=" + rawToken
	case "verify_email":
		return PublicBaseURL + "/verifikasi?token=" + rawToken
	case "invite_approved":
		return PublicBaseURL + "/daftar?invite=" + rawToken
	default:
		return ""
	}
}

// PublicBaseURL adalah alamat situs publik untuk tautan surel.
// Diisi saat start dari konfigurasi.
var PublicBaseURL = "http://localhost:3000"

// errTokenGone menandai token yang sudah tidak tersedia di memori.
var errTokenGone = &renderError{"tautan kedaluwarsa; minta ulang"}

// errUnknownTemplate menandai template yang tidak dikenali kode.
var errUnknownTemplate = &renderError{"template surel tidak dikenal"}

type renderError struct{ message string }

func (e *renderError) Error() string { return e.message }
