import { useMemo } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { EmptyState } from '@/components/ui'
import { computeTradeManagementHash } from '@/features/accounts/lib/trade-management-hash'
import {
  PengaturanPairModal,
  type CycleAppliedPreset,
} from '@/features/signals/components/PengaturanPairModal'
import { useAccounts, useStrategies } from '@/lib/queries'
import type {
  AppliedTradeManagementState,
  CommunityPresetsLocationState,
} from '@/pages/CommunityPresetsPage'

function resolveSafeFrom(raw: string | null | undefined, fallback: string): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return fallback
  return raw
}

export default function PairSettingsPage() {
  const { symbol: rawSymbol } = useParams<{ symbol: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()

  const symbol = (rawSymbol ?? '').trim().toUpperCase()
  const { data: strategies } = useStrategies()
  const { data: accounts } = useAccounts()

  const ila3UnderDev = useMemo(
    () => (strategies ?? []).some((s) => s.version === 'ila-3.0' && s.status === 'under_development'),
    [strategies],
  )
  const adaIla3 = useMemo(
    () =>
      (strategies ?? []).some(
        (s) => s.version === 'ila-3.0' && s.allowed && s.available && s.status !== 'under_development',
      ),
    [strategies],
  )
  const ila3TierLocked = useMemo(
    () =>
      Boolean(
        (strategies ?? []).some((s) => s.version === 'ila-3.0') && !ila3UnderDev && !adaIla3,
      ),
    [strategies, ila3UnderDev, adaIla3],
  )

  const rawStrategy = searchParams.get('strategy')
  const initialStrategy: 'ila-2.0' | 'ila-3.0' =
    rawStrategy === 'ila-3.0' && adaIla3 ? 'ila-3.0' : 'ila-2.0'

  const accountId = searchParams.get('accountId') || undefined
  const accountLabel = useMemo(() => {
    if (!accountId) return undefined
    return (accounts ?? []).find((a) => a.id === accountId)?.label
  }, [accounts, accountId])

  const initialCycle = useMemo(() => {
    const htf = searchParams.get('htf')
    const ltf = searchParams.get('ltf')
    if (htf && ltf) return { htf, ltf }
    return null
  }, [searchParams])

  const navState = (location.state as (AppliedTradeManagementState & { from?: string }) | null) ?? null
  const appliedCyclePreset: CycleAppliedPreset | null = navState?.appliedCyclePreset ?? null

  const fallbackFrom = accountId
    ? `/akun/${encodeURIComponent(accountId)}?sub=pair`
    : symbol
      ? `/sinyal?pair=${encodeURIComponent(symbol)}`
      : '/sinyal'
  const backTo = resolveSafeFrom(navState?.from ?? searchParams.get('from'), fallbackFrom)
  const backLabel = backTo.startsWith('/akun') ? 'Kembali ke Akun' : 'Kembali ke Sinyal'

  if (!symbol) {
    return (
      <div className="mx-auto w-full max-w-3xl py-8">
        <EmptyState
          title="Pair tidak ditemukan"
          description="Tautan pengaturan pair tidak menyertakan simbol yang valid."
          action={
            <Link
              to="/sinyal"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Kembali ke Sinyal
            </Link>
          }
        />
      </div>
    )
  }

  const handleBack = () => {
    navigate(backTo)
  }

  const handleConsumePreset = () => {
    if (!appliedCyclePreset) return
    navigate(`${location.pathname}${location.search}`, {
      replace: true,
      state: navState?.from ? { from: navState.from } : null,
    })
  }

  const handleOpenCommunityPresets = (ctx: {
    accountId: string
    strategy: 'ila-2.0' | 'ila-3.0'
    symbol: string
    htf: string
    ltf: string
    targetRR: number | null
    slRules: CycleAppliedPreset['slRules']
    partialRules: CycleAppliedPreset['partialRules']
  }) => {
    const qs = new URLSearchParams({
      symbol: ctx.symbol,
      htf: ctx.htf,
      ltf: ctx.ltf,
    })
    const returnUrl = `${location.pathname}${location.search}`
    const state: CommunityPresetsLocationState = {
      currentHash: computeTradeManagementHash(ctx.targetRR, ctx.slRules, ctx.partialRules),
      targetRR: ctx.targetRR,
      slRules: ctx.slRules,
      partialRules: ctx.partialRules,
      returnTo: returnUrl,
      backLabel: `Kembali ke Pengaturan ${symbol}`,
      cycleTarget: {
        accountId: ctx.accountId,
        strategy: ctx.strategy,
        htf: ctx.htf,
        ltf: ctx.ltf,
      },
    }
    navigate(`/akun/${encodeURIComponent(ctx.accountId)}/setelan-komunitas?${qs.toString()}`, {
      state,
    })
  }

  return (
    <PengaturanPairModal
      open
      asPage
      onClose={handleBack}
      onBack={handleBack}
      backLabel={backLabel}
      symbol={symbol}
      initialStrategy={initialStrategy}
      adaIla3={adaIla3}
      ila3UnderDev={ila3UnderDev}
      ila3TierLocked={ila3TierLocked}
      accountId={accountId}
      accountLabel={accountLabel}
      initialCycle={initialCycle}
      appliedCyclePreset={appliedCyclePreset}
      onConsumeAppliedCyclePreset={handleConsumePreset}
      onOpenCommunityPresets={handleOpenCommunityPresets}
    />
  )
}
