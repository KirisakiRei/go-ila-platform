import type { Signal } from '@/types/api'

export type Ila3StepState = 'done' | 'active' | 'pending' | 'invalid'

export type Ila3Substep = {
  id: string
  label: string
  detail: string
  state: Ila3StepState
}

export type Ila3StepItem = {
  id: 'htf' | 'ssmt' | 'cisd'
  title: string
  badge: string
  headline: string
  detail: string
  meta?: string
  state: Ila3StepState
  substeps: Ila3Substep[]
}

export type Ila3EntrySummary = {
  state: Ila3StepState
  confirmed: boolean
  headline: string
  note?: string
  direction?: string
  entryPrice?: number
  stopLoss?: number
  takeProfit?: number
  riskReward?: number
}

export type Ila3Timeline = {
  completedSteps: number
  label: string
  quarterInfo?: string
  ssmtResult?: string
  cisdLevel?: number
  nextStepSummary: string | null
  steps: [Ila3StepItem, Ila3StepItem, Ila3StepItem]
  entry: Ila3EntrySummary
}

function cisdName(direction?: string, details?: string): '+CISD' | '-CISD' | 'CISD' {
  if (details) {
    if (/\+CISD/i.test(details)) return '+CISD'
    if (/-CISD/i.test(details)) return '-CISD'
  }
  if (direction === 'BUY') return '+CISD'
  if (direction === 'SELL') return '-CISD'
  return 'CISD'
}

/**
 * buildIla3Timeline menyusun 3 tahap baku New ILA 3.0 + blok Entry dari payload sinyal:
 *   1. HTF Key Level (ERL/IRL valid + asumsi manipulasi)
 *   2. Quarterly SSMT (swing terkonfirmasi quarter baru menembus quarter sebelumnya)
 *   3. LTF CISD (wajib ERL, Model 1/2/3 berurutan ERL -> Break Body -> Entry RR 1:2)
 *
 * Terpisah sepenuhnya dari `ila2-progress.ts` agar perubahan ILA 3.0 tidak pernah
 * memengaruhi ILA 2.0.
 */
export function buildIla3Timeline(signal: Signal): Ila3Timeline {
  const status = (signal.status || '').toUpperCase()
  const htfLabel = (signal.htf || 'HTF').toUpperCase()
  const ltfLabel = (signal.ltf || 'LTF').toUpperCase()
  const isWaitCisd =
    status === 'WAIT_ILA3_CISD' || status === 'WAIT_ILA3_LTF_CISD_1' || status === 'WAIT_ILA3_LTF_CISD_2'
  const isWaitSsmt =
    status === 'WAIT_ILA3_SSMT' || status === 'WAIT_ILA3_MTF_REVERSAL' || status === 'WAIT_ILA3_MTF_FVG_RETR'
  const isWaitStatus =
    status === 'WAIT_ILA3_HTF_KEY_LEVEL' || isWaitSsmt || isWaitCisd

  const quarterInfo = signal.quarter_info?.trim() || undefined
  const ssmtResult = signal.ssmt_result?.trim() || undefined
  const htfDetails = signal.htf_sweep?.details?.trim() || ''
  const cisdDetails = signal.cisd?.details?.trim() || ''

  // Riwayat sinyal ILA 3.0 yang sudah selesai (EXPIRED, REJECTED, SUPERSEDED,
  // SKIPPED, ACKED, atau CANCELLED setelah entry terbentuk) tetap menyimpan
  // bukti konfirmasi HTF/SSMT/CISD & entry_price; jangan di-reset ke "Memantau".
  const hasConfirmedHistoryEntry =
    !isWaitStatus &&
    status !== 'INVALIDATED' &&
    signal.entry_price > 0 &&
    (Boolean(signal.cisd?.detected) || Boolean(ssmtResult) || Boolean(signal.htf_sweep?.detected))

  const isInvalid =
    status === 'INVALIDATED' || (status === 'CANCELLED' && !hasConfirmedHistoryEntry)
  const isLiveReadyStatus =
    status === 'READY_TO_ENTRY' ||
    status === 'OPPORTUNITY' ||
    status.startsWith('READY_ENTRY')
  const isReady = isLiveReadyStatus || status === 'CONSUMED' || hasConfirmedHistoryEntry
  const summaryText = `${signal.summary ?? ''} ${signal.next_action ?? ''}`
  const cisdLewat = isWaitCisd && /CISD sebelumnya sudah lewat/i.test(summaryText)
  const cisdLabel = cisdName(signal.direction, cisdLewat ? undefined : cisdDetails)
  const isBullishDir = cisdLabel === '+CISD' || signal.direction === 'BUY'

  const htfState: Ila3StepState =
    isReady || isWaitCisd || isWaitSsmt ? 'done' : isInvalid ? 'invalid' : 'active'

  const ssmtState: Ila3StepState =
    isReady || isWaitCisd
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

  // --- Step 1: HTF Key Level ---
  const htfSubsteps: Ila3Substep[] = [
    {
      id: 'ila3-htf-key',
      label: 'Key Level HTF',
      detail:
        htfDetails ||
        (htfState === 'done'
          ? `Key level ${htfLabel} (ERL/IRL) valid & tersentuh`
          : htfState === 'invalid'
            ? `Key level ${htfLabel} invalid (FTM/iFVG/digantikan)`
            : `Menunggu harga masuk key level ERL/IRL ${htfLabel}`),
      state: htfState,
    },
    {
      id: 'ila3-htf-quarter',
      label: 'Quarter Aktif',
      detail:
        quarterInfo ||
        (htfState === 'done'
          ? 'Asumsi manipulasi aktif di dalam cycle'
          : 'Menunggu sentuhan key level HTF'),
      state: htfState === 'done' ? 'done' : htfState === 'invalid' ? 'invalid' : 'pending',
    },
  ]

  const stepHTF: Ila3StepItem = {
    id: 'htf',
    title: `HTF Key Level (${htfLabel})`,
    badge: htfState === 'done' ? 'Valid' : htfState === 'invalid' ? 'Invalid' : 'Memantau',
    headline:
      htfState === 'done'
        ? 'Key level HTF valid & tersentuh (asumsi manipulasi)'
        : htfState === 'invalid'
          ? 'Key level HTF invalid (FTM/iFVG/digantikan)'
          : `Menunggu harga masuk key level ERL/IRL ${htfLabel}`,
    detail:
      htfDetails ||
      (htfState === 'done'
        ? `Key level ${htfLabel} (ERL/IRL) valid menentukan bias dan cycle aktif.`
        : `HTF ${htfLabel} menentukan arah setup (SIBI/Swing High = Sell, BISI/Swing Low = Buy).`),
    meta: quarterInfo,
    state: htfState,
    substeps: htfSubsteps,
  }

  // --- Step 2: Quarterly SSMT ---
  const ssmtSubsteps: Ila3Substep[] = [
    {
      id: 'ila3-ssmt-cycle',
      label: 'SSMT Cycle',
      detail:
        ssmtState === 'done'
          ? ssmtResult || 'SSMT terkonfirmasi di dalam cycle'
          : ssmtState === 'active'
            ? 'Menunggu swing quarter baru menembus high/low quarter sebelumnya'
            : `Dimulai setelah key level ${htfLabel} tersentuh`,
      state: ssmtState,
    },
    {
      id: 'ila3-ssmt-swing',
      label: 'Konfirmasi 3-Candle',
      detail:
        ssmtState === 'done'
          ? 'Swing 3-candle terkonfirmasi (candle kanan close)'
          : 'Menunggu candle kanan swing 3-candle close pada Q1-Q2, Q2-Q3, atau Q3-Q4',
      state: ssmtState === 'done' ? 'done' : 'pending',
    },
  ]

  const stepSSMT: Ila3StepItem = {
    id: 'ssmt',
    title: 'Quarterly SSMT',
    badge:
      ssmtState === 'done' ? 'Terkonfirmasi' : ssmtState === 'active' ? 'Menunggu SSMT' : 'Menunggu HTF',
    headline:
      ssmtState === 'done'
        ? ssmtResult || 'SSMT terkonfirmasi di dalam cycle'
        : ssmtState === 'active'
          ? 'Menunggu swing quarter baru menembus quarter sebelumnya'
          : 'Dimulai setelah candle masuk key level HTF',
    detail:
      ssmtState === 'done'
        ? 'Swing 3-candle terkonfirmasi di quarter baru menembus high/low quarter sebelumnya.'
        : 'SSMT sah setelah swing 3-candle (candle kanan close) pada Q1-Q2, Q2-Q3, atau Q3-Q4 menembus quarter sebelumnya.',
    meta: ssmtResult,
    state: ssmtState,
    substeps: ssmtSubsteps,
  }

  // --- Step 3: LTF CISD (berurutan ketat: ERL LTF -> Break Body CISD) ---
  let erlSubState: Ila3StepState = 'pending'
  let cisdSubState: Ila3StepState = 'pending'
  let erlDetail = 'Menunggu Quarterly SSMT terkonfirmasi'
  let cisdDetail = `Menunggu syarat ERL ${ltfLabel} terpenuhi`

  if (cisdState === 'done') {
    erlSubState = 'done'
    cisdSubState = 'done'
    if (/model\s*1\b|KONDISI_1/i.test(cisdDetails)) {
      erlDetail = `ERL ${ltfLabel} valid terkena wick`
      cisdDetail = `${cisdLabel} Model 1 terkonfirmasi (close body break · RR 1:2)`
    } else if (/model\s*2\b|KONDISI_2/i.test(cisdDetails)) {
      erlDetail = `ERL ${ltfLabel} FTM + iFVG terkonfirmasi`
      cisdDetail = `${cisdLabel} Model 2 terkonfirmasi (close body break · RR 1:2)`
    } else if (/model\s*3\b|KONDISI_3/i.test(cisdDetails)) {
      erlDetail = `ERL ${ltfLabel} FTM + SWL/SWH FTM terkonfirmasi`
      cisdDetail = `${cisdLabel} Model 3 terkonfirmasi (close body break · RR 1:2)`
    } else {
      erlDetail = `Syarat ERL ${ltfLabel} terpenuhi`
      cisdDetail = cisdDetails || `${cisdLabel} terkonfirmasi (close body break · RR 1:2)`
    }
  } else if (cisdState === 'invalid') {
    erlSubState = 'invalid'
    cisdSubState = 'invalid'
    erlDetail = 'Pencarian ERL LTF dihentikan — HTF key level invalid'
    cisdDetail = 'Setup batal sebelum CISD terkonfirmasi'
  } else if (cisdState === 'active') {
    if (cisdLewat) {
      erlSubState = 'active'
      erlDetail = `CISD sebelumnya sudah lewat — memantau ERL ${ltfLabel} baru selama HTF valid`
      cisdSubState = 'pending'
      cisdDetail = `Menunggu syarat ERL ${ltfLabel} baru sebelum break body ${cisdLabel}`
    } else {
      const waitBodyBreak = /menunggu close body menembus level CISD/i.test(cisdDetails)
      const unsweptMatch = cisdDetails.match(
        /(?:dasar|puncak)\s+sapuan\s+(-?[\d.,]+)\s+belum menyentuh\s+(swing high|swing low)\s+(-?[\d.,]+)/i,
      )
      const targetSwingLabel = isBullishDir ? 'Swing Low' : 'Swing High'

      if (unsweptMatch) {
        const sweepVal = unsweptMatch[1]?.replace(/^-/, '') ?? ''
        const keyVal = unsweptMatch[3]?.replace(/^-/, '') ?? ''
        erlSubState = 'active'
        erlDetail = `Belum menyentuh ${targetSwingLabel} ${keyVal} (sapuan ${sweepVal})`
        cisdSubState = 'pending'
        cisdDetail = `Menunggu sapuan ${targetSwingLabel} lebih dulu sebelum ${cisdLabel} sah`
      } else if (/belum iFVG/i.test(cisdDetails)) {
        erlSubState = 'active'
        erlDetail = 'FTM terbentuk — menunggu iFVG terkonfirmasi'
        cisdSubState = 'pending'
        cisdDetail = `Menunggu ${cisdLabel} Model 2 setelah iFVG terkonfirmasi`
      } else if (/SW[LH]\s*FTM terpenuhi/i.test(cisdDetails)) {
        erlSubState = 'done'
        erlDetail = isBullishDir ? 'SWH FTM terpenuhi (Model 3)' : 'SWL FTM terpenuhi (Model 3)'
        cisdSubState = 'active'
        cisdDetail = `Menunggu close body ${cisdLabel} menembus level CISD`
      } else if (/menunggu SW[LH]\s*FTM|tanpa iFVG/i.test(cisdDetails)) {
        erlSubState = 'active'
        erlDetail = 'FTM terbentuk (tanpa iFVG) — menunggu SWL/SWH FTM'
        cisdSubState = 'pending'
        cisdDetail = `Menunggu ${cisdLabel} Model 3 setelah SWL/SWH FTM terpenuhi`
      } else if (/belum ada swing/i.test(cisdDetails)) {
        erlSubState = 'active'
        erlDetail = `Menunggu terbentuknya ${targetSwingLabel} ${ltfLabel}`
        cisdSubState = 'pending'
        cisdDetail = `Menunggu terbentuknya ${targetSwingLabel} ${ltfLabel} lebih dulu`
      } else if (waitBodyBreak) {
        erlSubState = 'done'
        erlDetail = `Syarat ERL ${ltfLabel} terpenuhi`
        cisdSubState = 'active'
        cisdDetail = `Menunggu close body ${cisdLabel} menembus level CISD`
      } else {
        erlSubState = 'active'
        erlDetail = `Memantau sweep ERL ${ltfLabel} / FTM (tanpa batas quarter)`
        cisdSubState = 'pending'
        cisdDetail = `Menunggu syarat ERL ${ltfLabel} lalu close body ${cisdLabel}`
      }
    }
  }

  const cisdSubsteps: Ila3Substep[] = [
    {
      id: 'ila3-ltf-erl',
      label: 'ERL LTF / FTM',
      detail: erlDetail,
      state: erlSubState,
    },
    {
      id: 'ila3-ltf-cisd',
      label: `Break Body ${cisdLabel}`,
      detail: cisdDetail,
      state: cisdSubState,
    },
  ]

  const stepCISD: Ila3StepItem = {
    id: 'cisd',
    title: `LTF CISD (${ltfLabel})`,
    badge:
      cisdState === 'done'
        ? 'CISD Valid'
        : cisdState === 'active'
          ? 'Memantau'
          : cisdState === 'invalid'
            ? 'Batal'
            : 'Menunggu SSMT',
    headline:
      cisdState === 'done'
        ? `${cisdLabel} ${ltfLabel} terkonfirmasi (close body break · RR 1:2)`
        : cisdState === 'active'
          ? cisdLewat
            ? `CISD sebelumnya sudah lewat — memantau ${ltfLabel} selama HTF valid`
            : `Menunggu konfirmasi ${cisdLabel} pada ERL ${ltfLabel} (tanpa batas quarter/cycle)`
          : cisdState === 'invalid'
            ? 'Pencarian CISD batal karena HTF key level invalid'
            : `Dimulai setelah SSMT dan key level ${htfLabel} terpenuhi`,
    detail: cisdLewat
      ? `CISD sebelumnya sudah lewat (candle close lalu), tetap memantau ${ltfLabel} selama HTF key level valid.`
      : cisdDetails ||
        (cisdState === 'done'
          ? 'Entry di close candle konfirmasi, SL di ekstrem rangkaian, target tetap RR 1:2.'
          : `Key level LTF ${ltfLabel} wajib ERL (Model 1/2/3) dan konfirmasi close body menembus open pertama rangkaian.`),
    state: cisdState,
    substeps: cisdSubsteps,
  }

  // --- Step 4: Entry ---
  let entryState: Ila3StepState
  let entryHeadline: string
  let entryNote: string | undefined

  if (isInvalid) {
    entryState = 'invalid'
    entryHeadline = 'Belum ada (Setup batal)'
    entryNote = `Key level ${htfLabel} invalid sebelum konfirmasi CISD ${ltfLabel}.`
  } else if (isReady && signal.entry_price > 0) {
    entryState = 'done'
    entryHeadline = 'Entry terkonfirmasi'
  } else {
    entryState = 'pending'
    entryHeadline = 'Belum ada'
    entryNote = isWaitCisd
      ? `Level Entry, SL, dan TP aktif otomatis saat ${cisdLabel} ${ltfLabel} terkonfirmasi.`
      : isWaitSsmt
        ? `Menunggu Quarterly SSMT dan konfirmasi CISD di ${ltfLabel}.`
        : `Menunggu key level ${htfLabel} tersentuh, SSMT, lalu CISD di ${ltfLabel}.`
  }

  let nextStepSummary: string | null = null
  if (isReady) {
    nextStepSummary = isLiveReadyStatus
      ? `Setup ${cisdLabel} terkonfirmasi di ${ltfLabel} — siap eksekusi.`
      : `Setup ${cisdLabel} terkonfirmasi di ${ltfLabel}.`
  } else if (isWaitCisd) {
    const activeParts: string[] = []
    if (erlSubState === 'active') activeParts.push(erlDetail)
    if (cisdSubState === 'active') activeParts.push(cisdDetail)
    nextStepSummary =
      activeParts.length > 0
        ? `Di ${ltfLabel} (${cisdLabel}): ${activeParts.join(' · ')}.`
        : `Tunggu konfirmasi ${cisdLabel} di ${ltfLabel}.`
  } else if (isWaitSsmt) {
    nextStepSummary = 'Pantau Quarterly SSMT (swing 3-candle menembus quarter sebelumnya).'
  } else if (isInvalid) {
    nextStepSummary = `Key level ${htfLabel} invalid — tunggu key level baru di cycle berjalan.`
  } else {
    nextStepSummary = `Pantau sentuhan key level ERL/IRL di ${htfLabel}.`
  }

  const cisdLevel =
    !cisdLewat && signal.cisd && signal.cisd.cisd_level > 0 ? signal.cisd.cisd_level : undefined

  return {
    completedSteps,
    label,
    quarterInfo,
    ssmtResult,
    cisdLevel,
    nextStepSummary,
    steps: [stepHTF, stepSSMT, stepCISD],
    entry: {
      state: entryState,
      confirmed: isReady && signal.entry_price > 0,
      headline: entryHeadline,
      note: entryNote,
      direction: signal.direction,
      entryPrice: signal.entry_price > 0 ? signal.entry_price : undefined,
      stopLoss: signal.stop_loss > 0 ? signal.stop_loss : undefined,
      takeProfit: signal.take_profit > 0 ? signal.take_profit : undefined,
      riskReward: signal.risk_reward > 0 ? signal.risk_reward : undefined,
    },
  }
}
