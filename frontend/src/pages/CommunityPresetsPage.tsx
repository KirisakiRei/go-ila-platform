import { useMemo } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { EmptyState, Skeleton } from '@/components/ui'
import {
  normalizeAccountPartialRules,
  normalizeAccountSLRules,
  normalizeAccountTargetRR,
} from '@/features/accounts/components/TradeManagementSection'
import { TradeManagementPresetsModal } from '@/features/accounts/components/TradeManagementPresetsModal'
import { computeTradeManagementHash } from '@/features/accounts/lib/trade-management-hash'
import { useAccounts } from '@/lib/queries'
import type { PartialCloseRule, SLMoveRule } from '@/types/api'

export type CommunityPresetsLocationState = {
  currentHash?: string
  targetRR?: number | null
  slRules?: SLMoveRule[]
  partialRules?: PartialCloseRule[]
  returnTo?: string
  backLabel?: string
  cycleTarget?: {
    accountId: string
    strategy: 'ila-2.0' | 'ila-3.0'
    htf: string
    ltf: string
  }
}

export type AppliedTradeManagementState = {
  appliedTradeManagementPreset?: {
    targetRR: number | null
    slRules: SLMoveRule[]
    partialRules: PartialCloseRule[]
  }
  appliedCyclePreset?: {
    accountId: string
    strategy: 'ila-2.0' | 'ila-3.0'
    htf: string
    ltf: string
    targetRR: number | null
    slRules: SLMoveRule[]
    partialRules: PartialCloseRule[]
  }
}

function resolveSafeReturnPath(raw: string | null | undefined, fallback: string): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return fallback
  return raw
}

export default function CommunityPresetsPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const { data: accounts, isLoading } = useAccounts()

  const account = useMemo(
    () => (accounts ?? []).find((a) => a.id === id),
    [accounts, id],
  )

  const navState = (location.state as CommunityPresetsLocationState | null) ?? null
  const defaultReturnTo = id ? `/akun/${encodeURIComponent(id)}?sub=manajemen` : '/akun'
  const returnTo = resolveSafeReturnPath(
    navState?.returnTo ?? searchParams.get('from'),
    defaultReturnTo,
  )
  const backLabel =
    navState?.backLabel ??
    (returnTo.startsWith('/sinyal/atur')
      ? 'Kembali ke Pengaturan Pair'
      : 'Kembali ke Manajemen Trade')

  const initialScope = useMemo(() => {
    const sym = searchParams.get('symbol')?.toUpperCase() || undefined
    const htf = searchParams.get('htf') || undefined
    const ltf = searchParams.get('ltf') || undefined
    if (!sym && !htf && !ltf) return undefined
    return { symbol: sym, htf, ltf }
  }, [searchParams])

  const targetRR = useMemo(() => {
    if (navState && 'targetRR' in navState) return navState.targetRR ?? null
    return account ? normalizeAccountTargetRR(account) : null
  }, [navState, account])

  const slRules = useMemo(() => {
    if (navState?.slRules) return navState.slRules
    return account ? normalizeAccountSLRules(account) : []
  }, [navState, account])

  const partialRules = useMemo(() => {
    if (navState?.partialRules) return navState.partialRules
    return account ? normalizeAccountPartialRules(account) : []
  }, [navState, account])

  const currentHash = useMemo(
    () => navState?.currentHash || computeTradeManagementHash(targetRR, slRules, partialRules),
    [navState?.currentHash, targetRR, slRules, partialRules],
  )

  if (isLoading && !navState) {
    return (
      <div className="mx-auto w-full max-w-3xl space-y-4">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-14 w-full rounded-xl" />
        <Skeleton className="h-44 w-full rounded-xl" />
      </div>
    )
  }

  if (id && !isLoading && !account && !navState) {
    return (
      <div className="mx-auto w-full max-w-3xl py-8">
        <EmptyState
          title="Akun broker tidak ditemukan"
          description="Akun mungkin sudah dihapus atau tautan tidak valid."
          action={
            <Link
              to="/akun"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Kembali ke Daftar Akun
            </Link>
          }
        />
      </div>
    )
  }

  const handleBack = () => {
    navigate(returnTo)
  }

  const handleApply = (preset: {
    targetRR: number | null
    slRules: SLMoveRule[]
    partialRules: PartialCloseRule[]
  }) => {
    const nextState: AppliedTradeManagementState = navState?.cycleTarget
      ? {
          appliedCyclePreset: {
            ...navState.cycleTarget,
            ...preset,
          },
        }
      : {
          appliedTradeManagementPreset: preset,
        }
    navigate(returnTo, { replace: true, state: nextState })
  }

  return (
    <TradeManagementPresetsModal
      open
      asPage
      onClose={handleBack}
      onBack={handleBack}
      backLabel={backLabel}
      currentHash={currentHash}
      targetRR={targetRR}
      slRules={slRules}
      partialRules={partialRules}
      initialScope={initialScope}
      onApply={handleApply}
    />
  )
}
