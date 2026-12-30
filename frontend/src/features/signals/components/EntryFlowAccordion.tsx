import { useState } from 'react'
import { ChevronDown, Layers } from 'lucide-react'
import { SignalTechnicalTimeline } from '@/features/signals/components/SignalDetail'
import { cn } from '@/lib/utils'
import type { Signal, SignalSetupILA2, SignalSetupILA3 } from '@/types/api'

export function formatStrategyName(strategy?: string): string {
  if (strategy === 'ila-3.0') return 'ILA 3.0'
  if (strategy === 'ila-2.0') return 'ILA 2.0'
  return strategy ? strategy.toUpperCase() : 'ILA'
}

function formatKeyLevelSubtype(subtype?: string): string {
  switch (subtype) {
    case 'SWING_HIGH':
      return 'Swing High'
    case 'SWING_LOW':
      return 'Swing Low'
    case 'SIBI':
      return 'SIBI (FVG)'
    case 'BISI':
      return 'BISI (FVG)'
    default:
      return subtype || '—'
  }
}

function formatCisdModel(model?: string): string {
  switch (model) {
    case 'MODEL_1':
      return 'Model 1'
    case 'MODEL_2':
      return 'Model 2'
    case 'MODEL_3':
      return 'Model 3'
    default:
      return model || '—'
  }
}

function formatNyClock(iso?: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const hhmm = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d)
  return `${hhmm} NY`
}

function formatILA3SetupType(setupType?: string): string {
  switch (setupType) {
    case 'ENTRY_1_REVERSAL':
      return 'Reversal'
    case 'ENTRY_2_RETRACE':
      return 'Retrace'
    default:
      return setupType || '—'
  }
}

export function buildSetupChips(setupILA2?: SignalSetupILA2, setupILA3?: SignalSetupILA3): string[] {
  const chips: string[] = []
  if (setupILA2) {
    if (setupILA2.htf_key_level_type) {
      const sub = setupILA2.htf_key_level_subtype
        ? ` · ${formatKeyLevelSubtype(setupILA2.htf_key_level_subtype)}`
        : ''
      chips.push(`HTF ${setupILA2.htf_key_level_type}${sub}`)
    }
    if (setupILA2.cisd_model) {
      const dir = setupILA2.cisd_direction || 'CISD'
      chips.push(`${dir} ${formatCisdModel(setupILA2.cisd_model)}`)
    }
    return chips
  }
  if (setupILA3) {
    if (setupILA3.htf_key_level_type) {
      const sub = setupILA3.htf_key_level_subtype
        ? ` · ${formatKeyLevelSubtype(setupILA3.htf_key_level_subtype)}`
        : ''
      chips.push(`HTF ${setupILA3.htf_key_level_type}${sub}`)
    }
    if (setupILA3.setup_type) {
      chips.push(formatILA3SetupType(setupILA3.setup_type))
    }
    if (setupILA3.ssmt_confirmed) {
      chips.push('SSMT Terkonfirmasi')
    }
    if (setupILA3.cisd_model) {
      const dir = setupILA3.cisd_direction || 'CISD'
      chips.push(`${dir} ${formatCisdModel(setupILA3.cisd_model)}`)
    }
  }
  return chips
}

/** Ringkasan data setup khusus ILA 2.0 (dipisahkan penuh dari ILA 3.0). */
function ILA2StructuredSummary({ setup }: { setup: SignalSetupILA2 }) {
  return (
    <div className="rounded-xl border border-border/80 bg-card p-3.5 sm:p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Data Setup
      </p>
      <dl className="mt-2.5 space-y-2 text-xs">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">Key Level</dt>
          <dd className="font-medium text-foreground">{setup.htf_key_level_type || '—'}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">C2 HTF</dt>
          <dd className="font-mono tabular-nums text-foreground">
            {formatNyClock(setup.htf_c2_time)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">CISD</dt>
          <dd className="font-medium text-foreground">{formatCisdModel(setup.cisd_model)}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">ILA</dt>
          <dd className="font-medium text-foreground">2.0</dd>
        </div>
      </dl>
    </div>
  )
}

/** Ringkasan data setup khusus ILA 3.0 (dipisahkan penuh dari ILA 2.0). */
function ILA3StructuredSummary({ setup }: { setup: SignalSetupILA3 }) {
  return (
    <div className="rounded-xl border border-border/80 bg-card p-3.5 sm:p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Data Setup
      </p>
      <dl className="mt-2.5 space-y-2 text-xs">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">Key Level</dt>
          <dd className="font-medium text-foreground">{setup.htf_key_level_type || '—'}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">Tipe Setup</dt>
          <dd className="font-medium text-foreground">{formatILA3SetupType(setup.setup_type)}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">CISD</dt>
          <dd className="font-medium text-foreground">{formatCisdModel(setup.cisd_model)}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">ILA</dt>
          <dd className="font-medium text-foreground">3.0</dd>
        </div>
      </dl>
    </div>
  )
}

export function EntryFlowAccordion({
  signal,
  setupILA2,
  setupILA3,
  emptyMessage = 'Posisi ini tidak tertaut ke sinyal ILA otomatis, sehingga rincian alur analisis HTF/LTF tidak tersedia.',
}: {
  signal?: Signal
  setupILA2?: SignalSetupILA2
  setupILA3?: SignalSetupILA3
  emptyMessage?: string
}) {
  const [open, setOpen] = useState(false)

  if (!signal && !setupILA2 && !setupILA3) {
    return (
      <section className="rounded-2xl border border-border/80 bg-card/60 px-4 py-3.5 text-xs text-muted-foreground">
        {emptyMessage}
      </section>
    )
  }

  return (
    <section
      aria-label="Detail alur entry"
      className="overflow-hidden rounded-2xl border border-border bg-card"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-secondary/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5"
      >
        <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Layers className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span>Detail Alur Entry</span>
        </p>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150',
            open && 'rotate-180',
          )}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div className="space-y-4 border-t border-border/70 bg-secondary/10 px-4 py-4 sm:px-5">
          {setupILA2 && <ILA2StructuredSummary setup={setupILA2} />}
          {setupILA3 && <ILA3StructuredSummary setup={setupILA3} />}
          {signal && <SignalTechnicalTimeline signal={signal} />}
        </div>
      )}
    </section>
  )
}
