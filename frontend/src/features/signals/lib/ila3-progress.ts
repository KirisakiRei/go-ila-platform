import type { Signal } from '@/types/api'

export type Ila3StepState = 'done' | 'active' | 'pending' | 'invalid'

export type Ila3StepItem = {
  id: 'htf' | 'ssmt' | 'cisd'
  title: string
  badge: string
  headline: string
  detail: string
  meta?: string
  state: Ila3StepState
}

export type Ila3Timeline = {
  completedSteps: number
  label: string
  quarterInfo?: string
  ssmtResult?: string
  steps: [Ila3StepItem, Ila3StepItem, Ila3StepItem]
}

/**
 * buildIla3Timeline menyusun 3 tahap baku New ILA 3.0 dari payload sinyal:
 *   1. HTF Key Level (ERL/IRL valid + asumsi manipulasi)
 *   2. Quarterly SSMT (swing terkonfirmasi quarter baru menembus quarter sebelumnya)
 *   3. LTF CISD (wajib ERL, Model 1/2/3, close body break -> Entry RR 1:2)
 *
 * Terpisah sepenuhnya dari `ila2-progress.ts` agar perubahan ILA 3.0 tidak pernah
 * memengaruhi ILA 2.0.
 */
export function buildIla3Timeline(signal: Signal): Ila3Timeline {
  const status = (signal.status || '').toUpperCase()
  const htfLabel = (signal.htf || 'HTF').toUpperCase()
  const ltfLabel = (signal.ltf || 'LTF').toUpperCase()
  const isInvalid = status === 'INVALIDATED' || status === 'CANCELLED'
  const isReady =
    status === 'READY_TO_ENTRY' ||
    status === 'OPPORTUNITY' ||
    status === 'CONSUMED' ||
    status.startsWith('READY_ENTRY')
  const isWaitCisd = status === 'WAIT_ILA3_CISD' || status === 'WAIT_ILA3_LTF_CISD_1' || status === 'WAIT_ILA3_LTF_CISD_2'
  const isWaitSsmt = status === 'WAIT_ILA3_SSMT' || status === 'WAIT_ILA3_MTF_REVERSAL' || status === 'WAIT_ILA3_MTF_FVG_RETR'

  const quarterInfo = signal.quarter_info?.trim() || undefined
  const ssmtResult = signal.ssmt_result?.trim() || undefined
  const htfDetails = signal.htf_sweep?.details?.trim() || ''
  const cisdDetails = signal.cisd?.details?.trim() || ''

  const htfState: Ila3StepState = isReady || isWaitCisd || isWaitSsmt
    ? 'done'
    : isInvalid
      ? 'invalid'
      : 'active'

  const ssmtState: Ila3StepState = isReady || isWaitCisd
    ? 'done'
    : isWaitSsmt
      ? 'active'
      : isInvalid && Boolean(ssmtResult)
        ? 'done'
        : 'pending'

  const cisdState: Ila3StepState = isReady
    ? 'done'
    : isWaitCisd
      ? 'active'
      : isInvalid && Boolean(ssmtResult)
        ? 'invalid'
        : 'pending'

  const completedSteps = isReady ? 3 : isWaitCisd ? 2 : isWaitSsmt ? 1 : 0
  const label = isReady
    ? '3 / 3 Selesai (Setup Ready)'
    : isWaitCisd
      ? '2 / 3 Terkonfirmasi (Menunggu CISD LTF)'
      : isWaitSsmt
        ? '1 / 3 Asumsi Manipulasi (Menunggu SSMT)'
        : isInvalid
          ? 'Setup Batal (HTF Key Level Invalid)'
          : '0 / 3 Memantau (HTF Key Level)'

  const stepHTF: Ila3StepItem = {
    id: 'htf',
    title: `HTF Key Level (${htfLabel})`,
    badge:
      htfState === 'done'
        ? 'Valid'
        : htfState === 'invalid'
          ? 'Invalid'
          : 'Memantau',
    headline:
      htfState === 'done'
        ? 'Key level HTF valid & tersentuh (asumsi manipulasi).'
        : htfState === 'invalid'
          ? 'Key level HTF invalid (FTM/iFVG/digantikan).'
          : `Menunggu harga masuk key level ERL/IRL ${htfLabel}.`,
    detail:
      htfDetails ||
      (htfState === 'done'
        ? `Key level ${htfLabel} (ERL/IRL) valid menentukan bias dan cycle aktif.`
        : `HTF ${htfLabel} menentukan arah setup (SIBI/Swing High = Sell, BISI/Swing Low = Buy).`),
    meta: quarterInfo,
    state: htfState,
  }

  const stepSSMT: Ila3StepItem = {
    id: 'ssmt',
    title: 'Quarterly SSMT',
    badge:
      ssmtState === 'done'
        ? 'Terkonfirmasi'
        : ssmtState === 'active'
          ? 'Menunggu SSMT'
          : 'Menunggu HTF',
    headline:
      ssmtState === 'done'
        ? ssmtResult || 'SSMT terkonfirmasi di dalam cycle.'
        : ssmtState === 'active'
          ? 'Menunggu swing quarter baru menembus quarter sebelumnya.'
          : 'Dimulai setelah candle masuk key level HTF.',
    detail:
      ssmtState === 'done'
        ? 'Swing 3-candle terkonfirmasi di quarter baru menembus high/low quarter sebelumnya.'
        : 'SSMT sah setelah swing 3-candle (candle kanan close) pada Q1-Q2, Q2-Q3, atau Q3-Q4 menembus quarter sebelumnya.',
    meta: ssmtResult,
    state: ssmtState,
  }

  const stepCISD: Ila3StepItem = {
    id: 'cisd',
    title: `LTF CISD (${ltfLabel})`,
    badge:
      cisdState === 'done'
        ? 'Setup Ready'
        : cisdState === 'active'
          ? 'Menunggu CISD'
          : cisdState === 'invalid'
            ? 'Batal'
            : 'Menunggu SSMT',
    headline:
      cisdState === 'done'
        ? `CISD ${ltfLabel} terkonfirmasi (close body break · RR 1:2).`
        : cisdState === 'active'
          ? `Menunggu konfirmasi CISD pada ERL ${ltfLabel} (tanpa batas quarter/cycle).`
          : cisdState === 'invalid'
            ? 'Pencarian CISD batal karena HTF key level invalid.'
            : `Dimulai setelah SSMT dan key level ${htfLabel} terpenuhi.`,
    detail:
      cisdDetails ||
      (cisdState === 'done'
        ? 'Entry di close candle konfirmasi, SL di ekstrem rangkaian, target tetap RR 1:2.'
        : `Key level LTF ${ltfLabel} wajib ERL (Model 1/2/3) dan konfirmasi close body menembus open pertama rangkaian.`),
    state: cisdState,
  }

  return {
    completedSteps,
    label,
    quarterInfo,
    ssmtResult,
    steps: [stepHTF, stepSSMT, stepCISD],
  }
}
