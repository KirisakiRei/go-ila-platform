import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui'
import { LanguageToggle } from '@/components/public/LanguageToggle'
import { describeAuthError } from '@/features/auth/schemas'
import { authApi } from '@/lib/auth-api'
import { usePublicLang } from '@/lib/public-lang'

/**
 * VerifyEmailPage memproses tautan verifikasi sekali pakai.
 *
 * Verifikasi dijalankan lewat query dengan `retry: false`: tautan yang gagal
 * tidak dicoba ulang, karena tokennya sudah dianggap tidak sah.
 */
export default function VerifyEmailPage() {
  const [lang] = usePublicLang()
  const isEN = lang === 'en'
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''

  const verify = useQuery({
    queryKey: ['auth', 'verify-email', token],
    queryFn: () => authApi.verifyEmail(token),
    enabled: token !== '',
    retry: false,
    staleTime: Infinity,
  })

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div className="space-y-1">
            <CardTitle className="text-base">{isEN ? 'Email verification' : 'Verifikasi email'}</CardTitle>
            <CardDescription className="text-xs">
              {isEN
                ? 'Email verification is required to connect broker accounts and subscribe.'
                : 'Verifikasi email diperlukan untuk menghubungkan broker dan berlangganan.'}
            </CardDescription>
          </div>
          <LanguageToggle tone="auth" />
        </CardHeader>
        <CardContent className="space-y-3">
          {!token && (
            <Alert variant="destructive">
              {isEN
                ? 'Incomplete verification link. Request a new link from the Security page in settings.'
                : 'Tautan tidak lengkap. Minta tautan baru dari halaman Keamanan di pengaturan.'}
            </Alert>
          )}
          {token && verify.isPending && (
            <Alert variant="info">{isEN ? 'Checking link…' : 'Memeriksa tautan…'}</Alert>
          )}
          {verify.isSuccess && (
            <Alert variant="success">
              {isEN
                ? 'Email verified. You are ready to continue.'
                : 'Email terverifikasi. Anda bisa melanjutkan.'}
            </Alert>
          )}
          {verify.isError && (
            <Alert variant="destructive">{describeAuthError(verify.error, lang)}</Alert>
          )}
          <Button className="w-full" onClick={() => (window.location.href = '/app/mulai')}>
            {isEN ? 'Continue to next step' : 'Lanjutkan ke langkah berikutnya'}
          </Button>
          <p className="text-center text-[12px] text-muted-foreground">
            <a href="/app/pengaturan" className="underline">
              {isEN ? 'Open settings' : 'Buka pengaturan'}
            </a>
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
