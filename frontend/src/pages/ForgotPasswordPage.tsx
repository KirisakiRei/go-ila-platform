import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Alert, Button, Input, Label } from '@/components/ui'
import { AuthLayout } from '@/features/auth/components/AuthLayout'
import { authApi } from '@/lib/auth-api'
import { usePublicLang } from '@/lib/public-lang'

/**
 * ForgotPasswordPage meminta tautan reset.
 *
 * Pesan sukses selalu sama, termasuk untuk alamat yang tidak terdaftar:
 * membedakan keduanya akan membocorkan daftar pelanggan (plans/17 §3.2).
 */
export default function ForgotPasswordPage() {
  const [lang] = usePublicLang()
  const isEN = lang === 'en'
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)

  const submit = useMutation({
    mutationFn: () => authApi.forgotPassword(email),
    onSuccess: () => setSent(true),
    onError: () => setSent(true),
  })

  return (
    <AuthLayout
      footer={
        <>
          {isEN ? 'Remember your password? ' : 'Ingat kata sandi? '}
          <Link to="/login" className="font-medium text-foreground underline underline-offset-4">
            {isEN ? 'Sign in' : 'Masuk'}
          </Link>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">
            {isEN ? 'Forgot password' : 'Lupa kata sandi'}
          </h1>
          <p className="text-[13px] text-muted-foreground">
            {isEN
              ? 'Enter your account email address. The reset link expires in one hour and can only be used once.'
              : 'Masukkan alamat email akun Anda. Tautan berlaku satu jam dan hanya bisa dipakai sekali.'}
          </p>
        </header>

        {sent ? (
          <div className="flex flex-col gap-4">
            <Alert variant="success">
              {isEN
                ? 'If that address is registered, a reset link has been sent. Please check your inbox and spam folder.'
                : 'Bila alamat itu terdaftar, tautan reset sudah dikirim. Periksa kotak masuk dan folder spam.'}
            </Alert>
            <Button asChild variant="outline" className="w-full">
              <Link to="/login">{isEN ? 'Back to sign in' : 'Kembali ke halaman masuk'}</Link>
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (email && !submit.isPending) submit.mutate()
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder={isEN ? 'you@email.com' : 'nama@email.com'}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={!email || submit.isPending}>
              {submit.isPending
                ? isEN
                  ? 'Sending link…'
                  : 'Mengirim tautan…'
                : isEN
                  ? 'Send reset link'
                  : 'Kirim tautan reset'}
            </Button>
          </form>
        )}
      </div>
    </AuthLayout>
  )
}
