import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { Alert, Button, Input, Label } from '@/components/ui'
import { AuthLayout } from '@/features/auth/components/AuthLayout'
import { describeAuthError } from '@/features/auth/schemas'
import { authApi } from '@/lib/auth-api'
import { usePublicLang } from '@/lib/public-lang'

/**
 * ResetPasswordPage menukar token menjadi kata sandi baru.
 *
 * Sesudah berhasil, seluruh perangkat keluar otomatis: backend menaikkan
 * `session_version` sehingga token lama tidak berlaku (plans/17 §3.3).
 */
export default function ResetPasswordPage() {
  const [lang] = usePublicLang()
  const isEN = lang === 'en'
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = useMutation({
    mutationFn: () => authApi.resetPassword(token, password),
    onSuccess: () => setDone(true),
    onError: (err) => setError(describeAuthError(err, lang)),
  })

  const mismatch = confirm.length > 0 && password !== confirm
  const canSubmit = token !== '' && password.length >= 8 && password === confirm

  return (
    <AuthLayout
      footer={
        <>
          {isEN ? 'Remember your password? ' : 'Sudah ingat kata sandi? '}
          <Link to="/login" className="font-medium text-foreground underline underline-offset-4">
            {isEN ? 'Sign in' : 'Masuk'}
          </Link>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">
            {isEN ? 'Reset password' : 'Atur ulang kata sandi'}
          </h1>
          <p className="text-[13px] text-muted-foreground">
            {isEN
              ? 'At least 8 characters. Once saved, all active devices will be required to sign in again.'
              : 'Minimal 8 karakter. Setelah tersimpan, semua perangkat akan diminta masuk kembali.'}
          </p>
        </header>

        {!token && (
          <Alert variant="destructive">
            {isEN
              ? 'Incomplete reset link. Request a new link from the forgot password page.'
              : 'Tautan tidak lengkap. Minta tautan baru dari halaman lupa kata sandi.'}
          </Alert>
        )}
        {error && <Alert variant="destructive">{error}</Alert>}

        {done ? (
          <div className="flex flex-col gap-4">
            <Alert variant="success">{isEN ? 'Password updated.' : 'Kata sandi diperbarui.'}</Alert>
            <Button asChild className="w-full">
              <Link to="/login">
                {isEN ? 'Sign in with new password' : 'Masuk dengan kata sandi baru'}
              </Link>
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (canSubmit && !submit.isPending) submit.mutate()
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="password">{isEN ? 'New password' : 'Kata sandi baru'}</Label>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="confirm">{isEN ? 'Confirm password' : 'Ulangi kata sandi'}</Label>
              <Input
                id="confirm"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
              />
              {mismatch && (
                <p className="text-[11px] text-muted-foreground">
                  {isEN ? 'Passwords do not match.' : 'Kata sandi belum sama.'}
                </p>
              )}
            </div>
            <Button type="submit" className="w-full" disabled={!canSubmit || submit.isPending}>
              {submit.isPending
                ? isEN
                  ? 'Saving…'
                  : 'Menyimpan…'
                : isEN
                  ? 'Save password'
                  : 'Simpan kata sandi'}
            </Button>
          </form>
        )}
      </div>
    </AuthLayout>
  )
}
