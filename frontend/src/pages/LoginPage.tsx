import { Link } from 'react-router-dom'
import { AuthLayout } from '@/features/auth/components/AuthLayout'
import { LoginForm } from '@/features/auth/components/LoginForm'
import { publicSiteUrl } from '@/lib/platform'
import { usePublicLang } from '@/lib/public-lang'
import { useInviteOnly } from '@/lib/use-invite-only'

export default function LoginPage() {
  const inviteOnly = useInviteOnly()
  const [lang] = usePublicLang()
  const isEN = lang === 'en'

  return (
    <AuthLayout
      footer={
        inviteOnly ? (
          <>
            {isEN ? "Don't have an invite yet? " : 'Belum punya akses undangan? '}
            <a
              href={publicSiteUrl('/#ajukan-akses')}
              className="font-semibold text-foreground underline underline-offset-4 transition-opacity hover:opacity-80"
            >
              {isEN ? 'Request Access' : 'Ajukan Akses'}
            </a>
          </>
        ) : (
          <>
            {isEN ? "Don't have an account? " : 'Belum punya akun? '}
            <Link
              to="/register"
              className="font-semibold text-foreground underline underline-offset-4 transition-opacity hover:opacity-80"
            >
              {isEN ? 'Sign up' : 'Daftar'}
            </Link>
          </>
        )
      }
    >
      <LoginForm />
    </AuthLayout>
  )
}
