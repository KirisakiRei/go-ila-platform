package emailguard

import "strings"

// disposableDomains berisi daftar domain email sekali pakai populer yang ditolak
// pada registrasi dan klaim promo gratis untuk mencegah pembuatan akun massal.
var disposableDomains = map[string]struct{}{
	"10minutemail.com":       {},
	"10minutemail.net":       {},
	"20minutemail.com":       {},
	"dispostable.com":        {},
	"dropmail.me":            {},
	"emailondeck.com":        {},
	"fakeinbox.com":          {},
	"getairmail.com":         {},
	"getnada.com":            {},
	"guerrillamail.biz":      {},
	"guerrillamail.com":      {},
	"guerrillamail.de":       {},
	"guerrillamail.info":     {},
	"guerrillamail.net":      {},
	"guerrillamail.org":      {},
	"guerrillamailblock.com": {},
	"harakirimail.com":       {},
	"inboxkitten.com":        {},
	"mailcatch.com":          {},
	"maildrop.cc":            {},
	"mailinator.com":         {},
	"mailinator.net":         {},
	"mailnesia.com":          {},
	"mintemail.com":          {},
	"mohmal.com":             {},
	"mytemp.email":           {},
	"nada.email":             {},
	"sharklasers.com":        {},
	"spam4.me":               {},
	"spamgourmet.com":        {},
	"temp-mail.io":           {},
	"temp-mail.org":          {},
	"tempail.com":            {},
	"tempinbox.com":          {},
	"tempmail.com":           {},
	"tempmail.net":           {},
	"tempmail.plus":          {},
	"tempmailaddress.com":    {},
	"tempmailo.com":          {},
	"throwawaymail.com":      {},
	"tmpmail.net":            {},
	"tmpmail.org":            {},
	"trashmail.com":          {},
	"trashmail.de":           {},
	"trashmail.me":           {},
	"trashmail.net":          {},
	"yopmail.com":            {},
	"yopmail.fr":             {},
	"yopmail.net":            {},
}

// IsDisposable memeriksa apakah alamat email berasal dari layanan email sementara.
func IsDisposable(email string) bool {
	s := strings.ToLower(strings.TrimSpace(email))
	at := strings.LastIndex(s, "@")
	if at <= 0 || at >= len(s)-1 {
		return false
	}
	domain := strings.TrimSpace(s[at+1:])
	if _, blocked := disposableDomains[domain]; blocked {
		return true
	}
	for d := range disposableDomains {
		if strings.HasSuffix(domain, "."+d) {
			return true
		}
	}
	return false
}
