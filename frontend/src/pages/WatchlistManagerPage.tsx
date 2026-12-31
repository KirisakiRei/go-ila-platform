import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Alert } from '@/components/ui'
import { useAuthContext } from '@/features/auth/hooks/use-auth'
import { WatchlistManagerModal } from '@/features/signals/components/WatchlistManagerModal'

function resolveSafeFrom(raw: string | null | undefined, fallback: string): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return fallback
  return raw
}

export default function WatchlistManagerPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const { user } = useAuthContext()

  const stateFrom = (location.state as { from?: string } | null)?.from
  const backTo = resolveSafeFrom(stateFrom ?? searchParams.get('from'), '/sinyal')
  const backLabel = backTo.startsWith('/akun') ? 'Kembali ke Akun' : 'Kembali ke Sinyal'
  const promoPairRestriction = user?.promo_pair_restriction ?? null

  const handleBack = () => {
    navigate(backTo)
  }

  return (
    <div className="space-y-4">
      {promoPairRestriction && promoPairRestriction.allowed_pairs.length > 0 && (
        <div className="mx-auto w-full max-w-4xl">
          <Alert className="text-xs">
            Promo {promoPairRestriction.coupon_code} aktif untuk{' '}
            {new Intl.ListFormat('id-ID', { style: 'long', type: 'conjunction' }).format(
              promoPairRestriction.allowed_pairs,
            )}
            . Semua pair terbuka setelah promo berakhir.
          </Alert>
        </div>
      )}
      <WatchlistManagerModal
        open
        asPage
        onClose={handleBack}
        onBack={handleBack}
        backLabel={backLabel}
      />
    </div>
  )
}
