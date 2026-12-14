package emailguard

import "testing"

func TestIsDisposable(t *testing.T) {
	blocked := []string{
		"user@mailinator.com",
		"TEST@YOPMAIL.COM",
		"foo@sub.guerrillamail.com",
		"bot@temp-mail.org",
	}
	for _, e := range blocked {
		if !IsDisposable(e) {
			t.Errorf("IsDisposable(%q) = false, ingin true", e)
		}
	}

	allowed := []string{
		"ryan@gmail.com",
		"user@rekavia.com",
		"trader@outlook.com",
		"invalid-email",
		"",
	}
	for _, e := range allowed {
		if IsDisposable(e) {
			t.Errorf("IsDisposable(%q) = true, ingin false", e)
		}
	}
}
