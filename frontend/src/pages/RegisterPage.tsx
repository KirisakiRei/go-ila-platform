import { Link, useSearchParams } from 'react-router-dom'
import { AuthLayout } from '@/features/auth/components/AuthLayout'
import { RegisterForm } from '@/features/auth/components/RegisterForm'
import { useAccessMode } from '@/lib/use-invite-only'
import { hasActiveLaunchPromo } from '@/lib/billing-visibility'
import { useInviteCheck } from '@/lib/invite-api'
import { usePublicLang } from '@/lib/public-lang'

/** Kerangka halaman dengan tautan ke halaman masuk, dipakai semua keadaan. */
function Bungkus({ children, isEN }: { children: React.ReactNode; isEN: boolean }) {
  return (
    <AuthLayout
      footer={
        <>
          {isEN ? 'Already have an account? ' : 'Sudah punya akun? '}
          <Link to="/login" className="font-medium text-foreground underline underline-offset-4">
            {isEN ? 'Sign in' : 'Masuk'}
          </Link>
        </>
      }
    >
      {children}
    </AuthLayout>
  )
}

/** Kartu penjelasan ketika pendaftaran tidak bisa dilanjutkan. */
function TidakBisaMasuk({ judul, isi, isEN }: { judul: string; isi: string; isEN: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-lg font-bold tracking-tight text-foreground">{judul}</h1>
      <p className="text-sm leading-relaxed text-muted-foreground">{isi}</p>
      <Link
        to="/login"
        className="mt-1 inline-flex h-10 items-center justify-center rounded-lg bg-foreground px-4 text-sm font-semibold text-background"
      >
        {isEN ? 'Sign in to account' : 'Masuk ke akun'}
      </Link>
    </div>
  )
}

export default function RegisterPage() {
  const [lang] = usePublicLang()
  const isEN = lang === 'en'
  const [params] = useSearchParams()
  const inviteCode = params.get('invite')?.trim() ?? ''
  const paket = params.get('paket')?.trim() ?? ''
  const voucher = params.get('voucher')?.trim() ?? ''
  const { accessMode, status } = useAccessMode()
  const inviteOnly = accessMode === 'invite_only'
  const isPreRegister = accessMode === 'pre_register'
  const billingHiddenForNewUser =
    (status?.billing_hide_until_days_left ?? 0) > 0 && hasActiveLaunchPromo(status)
  const nextPath =
    isPreRegister && !inviteCode
      ? '/lobby'
      : paket && !billingHiddenForNewUser
        ? `/langganan/bayar?${new URLSearchParams({
            paket,
            ...(voucher ? { voucher } : {}),
          }).toString()}`
        : inviteCode || paket
          ? '/dashboard'
          : undefined
  const cek = useInviteCheck(inviteCode || null)

  // Tanpa kode undangan dan platform tertutup: tidak ada jalan mendaftar.
  if (!inviteCode && inviteOnly) {
    return (
      <Bungkus isEN={isEN}>
        <TidakBisaMasuk
          isEN={isEN}
          judul={isEN ? 'Invite-only access' : 'Akses lewat undangan'}
          isi={
            isEN
              ? 'Open registration is currently closed. Accounts are created via an admin invite link. Already have an account? Sign in as usual.'
              : 'Pendaftaran mandiri sedang ditutup. Akun dibuat lewat tautan undangan dari admin. Sudah punya akun? Silakan masuk seperti biasa.'
          }
        />
      </Bungkus>
    )
  }

  // Ada kode undangan: tampilkan formulir hanya setelah kodenya terbukti berlaku.
  // Keputusan tetap diambil backend saat formulir dikirim; pemeriksaan ini
  // hanya supaya orang tidak mengisi formulir yang pasti ditolak.
  if (inviteCode) {
    if (cek.isPending) {
      return (
        <Bungkus isEN={isEN}>
          <p className="text-sm text-muted-foreground">
            {isEN ? 'Verifying invite link…' : 'Memeriksa tautan undangan…'}
          </p>
        </Bungkus>
      )
    }

    if (cek.isError || !cek.data?.valid) {
      return (
        <Bungkus isEN={isEN}>
          <TidakBisaMasuk
            isEN={isEN}
            judul={isEN ? 'Invite link invalid' : 'Undangan tidak berlaku'}
            isi={
              isEN
                ? 'This link has been used up, expired, or revoked. Request a new invite link from an administrator.'
                : 'Tautan ini sudah habis, kedaluwarsa, atau dicabut. Minta tautan baru ke admin.'
            }
          />
        </Bungkus>
      )
    }

    return (
      <Bungkus isEN={isEN}>
        <RegisterForm inviteCode={inviteCode} nextPath={nextPath} />
      </Bungkus>
    )
  }

  return (
    <Bungkus isEN={isEN}>
      {isPreRegister && (
        <div className="mb-4 rounded-xl border border-border bg-secondary/40 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
          {isEN
            ? 'Pre-Register: After creating your account, verify Discord to claim your first month free starting January 1.'
            : 'Pre-Register: Setelah membuat akun, verifikasi Discord untuk klaim bulan pertama gratis mulai 1 Januari.'}
        </div>
      )}
      <RegisterForm nextPath={nextPath} />
    </Bungkus>
  )
}
