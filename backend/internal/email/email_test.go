package email

import (
	"context"
	"errors"
	"strings"
	"testing"

	"ila/backend/internal/model"
)

type mapTokenSource map[string]string

func (m mapTokenSource) TokenFor(id string) (string, bool) {
	v, ok := m[id]
	return v, ok
}

func TestRenderInviteApprovedHTMLAndEscaping(t *testing.T) {
	PublicBaseURL = "https://ilatrading.com"
	row := model.EmailOutbox{
		ID:       "outbox-1",
		ToEmail:  "trader@example.com",
		Template: "invite_approved",
		Payload:  `{"name":"<script>alert(1)</script> Budi"}`,
	}

	msg, err := Render(row, mapTokenSource{"outbox-1": "INVITECODE123"})
	if err != nil {
		t.Fatalf("render gagal: %v", err)
	}
	wantLink := "https://ilatrading.com/daftar?invite=INVITECODE123"
	if !strings.Contains(msg.Body, wantLink) {
		t.Fatalf("body plain-text tidak memuat link: %s", msg.Body)
	}
	if !strings.Contains(msg.HTML, wantLink) {
		t.Fatalf("HTML tidak memuat link: %s", msg.HTML)
	}
	if strings.Contains(msg.HTML, "<script>") {
		t.Fatalf("nama pemohon tidak ter-escape di HTML")
	}
	if !strings.Contains(msg.HTML, "Create Account with Invitation") {
		t.Fatalf("tombol CTA tidak muncul di HTML")
	}
}

func TestRenderRegisterOTPEnglishAndNoCodeInSubject(t *testing.T) {
	PublicBaseURL = "https://ilatrading.com"
	row := model.EmailOutbox{
		ID:       "outbox-otp",
		ToEmail:  "trader@example.com",
		Template: "register_otp",
		Payload:  `{}`,
	}
	code := "465729"
	msg, err := Render(row, mapTokenSource{"outbox-otp": code})
	if err != nil {
		t.Fatalf("render otp gagal: %v", err)
	}
	if strings.Contains(msg.Subject, code) {
		t.Fatalf("subject tidak boleh memuat kode OTP: %q", msg.Subject)
	}
	if msg.Subject != "Your Imaginary Liquidity verification code" {
		t.Fatalf("subject tidak sesuai: %q", msg.Subject)
	}
	if !strings.Contains(msg.HTML, code) || !strings.Contains(msg.Body, code) {
		t.Fatalf("kode OTP harus tetap ada di body & HTML")
	}
	if !strings.Contains(msg.HTML, `lang="en"`) {
		t.Fatalf("HTML harus memakai lang=\"en\"")
	}
}

func TestSMTPSenderMultipartAndEnvelopeFrom(t *testing.T) {
	addr, header := envelopeFrom("Imaginary Liquidity <favcreamyy@gmail.com>")
	if addr != "favcreamyy@gmail.com" {
		t.Fatalf("envelope address salah: got %q", addr)
	}
	if !strings.Contains(header, "Imaginary Liquidity") || !strings.Contains(header, "favcreamyy@gmail.com") {
		t.Fatalf("header From salah: got %q", header)
	}

	sender := NewSMTPSender(Config{
		Host: "smtp.gmail.com",
		Port: 587,
		From: "Imaginary Liquidity <favcreamyy@gmail.com>",
	})
	raw := string(sender.render(Message{
		To:      "user@example.com\r\nBcc: evil@example.com",
		Subject: "Undangan Akses",
		Body:    "Halo versi teks",
		HTML:    "<html><body>Halo versi HTML</body></html>",
	}))
	if !strings.Contains(raw, "Content-Type: multipart/alternative;") {
		t.Fatalf("expected multipart/alternative header, got:\n%s", raw)
	}
	if !strings.Contains(raw, "Content-Type: text/plain; charset=UTF-8") || !strings.Contains(raw, "Content-Type: text/html; charset=UTF-8") {
		t.Fatalf("expected both text/plain and text/html parts")
	}
	if strings.Contains(raw, "\r\nBcc: evil@example.com") {
		t.Fatalf("header injection CRLF harus disanitasi")
	}
}

type stubSender struct {
	err  error
	sent []Message
}

func (s *stubSender) Send(_ context.Context, msg Message) error {
	s.sent = append(s.sent, msg)
	return s.err
}

func TestFallbackSenderResendsImmediatelyOnPrimaryError(t *testing.T) {
	msg := Message{To: "trader@example.com", Subject: "Kode Verifikasi", Body: "OTP: 123456"}

	t.Run("utama sukses tidak memanggil cadangan", func(t *testing.T) {
		primary := &stubSender{}
		fallback := &stubSender{}
		s := NewFallbackSender(primary, fallback, nil)
		if err := s.Send(context.Background(), msg); err != nil {
			t.Fatalf("tidak boleh error: %v", err)
		}
		if len(primary.sent) != 1 || len(fallback.sent) != 0 {
			t.Fatalf("jumlah kirim salah: primary=%d fallback=%d", len(primary.sent), len(fallback.sent))
		}
	})

	t.Run("utama limit langsung kirim ulang pesan sama lewat cadangan", func(t *testing.T) {
		primary := &stubSender{err: errors.New("450 daily sending quota exceeded")}
		fallback := &stubSender{}
		s := NewFallbackSender(primary, fallback, nil)
		if err := s.Send(context.Background(), msg); err != nil {
			t.Fatalf("fallback sukses harus return nil, dapat: %v", err)
		}
		if len(primary.sent) != 1 || len(fallback.sent) != 1 {
			t.Fatalf("jumlah kirim salah: primary=%d fallback=%d", len(primary.sent), len(fallback.sent))
		}
		if fallback.sent[0] != msg {
			t.Fatalf("pesan fallback tidak identik: got %+v want %+v", fallback.sent[0], msg)
		}
	})

	t.Run("keduanya gagal mengembalikan error gabungan", func(t *testing.T) {
		primary := &stubSender{err: errors.New("resend quota exceeded")}
		fallback := &stubSender{err: errors.New("brevo auth failed")}
		s := NewFallbackSender(primary, fallback, nil)
		err := s.Send(context.Background(), msg)
		if err == nil || !strings.Contains(err.Error(), "resend quota exceeded") || !strings.Contains(err.Error(), "brevo auth failed") {
			t.Fatalf("error gabungan tidak sesuai: %v", err)
		}
	})
}
