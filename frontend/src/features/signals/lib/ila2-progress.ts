import { formatNYTime, formatPrice } from '@/lib/format'
import type { Signal } from '@/types/api'

export type Ila2StepState = 'done' | 'active' | 'pending' | 'invalid'

export type Ila2Substep = {
  id: string
  label: string
  detail: string
  state: Ila2StepState
}

export type Ila2Timeline = {
  completedSteps: number
  /** Kalimat ringkas & actionable untuk kotak "Langkah Berikutnya" (null bila fallback ke next_action engine). */
  nextStepSummary: string | null
  htf: {
    state: Ila2StepState
    title: string
    headline: string
    details: string[]
    substeps: Ila2Substep[]
  }
  ltf: {
    state: Ila2StepState
    title: string
    erlStatus: string
    cisdStatus: string
    cisdLevel?: number
    substeps: Ila2Substep[]
  }
  entry: {
    state: Ila2StepState
    confirmed: boolean
    headline: string
    note?: string
    direction?: string
    entryPrice?: number
    stopLoss?: number
    takeProfit?: number
    riskReward?: number
  }
}

function formatJamRingkas(iso?: string): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  const wib = new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  }).format(date)
  const ny = formatNYTime(iso)
  return `${wib} WIB · ${ny}`
}

function extractMatch(text: string, regex: RegExp): string | null {
  const m = text.match(regex)
  return m?.[1]?.trim() || null
}

function cisdName(direction: string, details: string): string {
  if (/-CISD/i.test(details)) return '-CISD'
  if (/\+CISD/i.test(details)) return '+CISD'
  if (direction === 'SELL') return '-CISD'
  if (direction === 'BUY') return '+CISD'
  return 'CISD'
}

/**
 * buildIla2Timeline menurunkan 3 langkah progres New ILA 2.0 (HTF → LTF → Entry)
 * dari payload Signal untuk ditampilkan pada vertical stepper.
 *
 * shortcut: parses deterministic engine detail strings; upgrade if proto adds
 * structured cisd.condition or htf_sweep.key_level_kind fields.
 */
export function buildIla2Timeline(signal: Signal): Ila2Timeline {
  const status = (signal.status || '').toUpperCase()
  const htfLabel = signal.htf || 'HTF'
  const ltfLabel = signal.ltf || 'LTF'
  const htfDetails = signal.htf_sweep?.details ?? ''
  const cisdDetails = signal.cisd?.details ?? ''
  const summaryText = `${signal.summary ?? ''} ${signal.next_action ?? ''}`

  const isInvalid = status === 'INVALIDATED' || status === 'CANCELLED'
  const isEntryConfirmed =
    status === 'READY_TO_ENTRY' ||
    status === 'OPPORTUNITY' ||
    status === 'CONSUMED' ||
    (Boolean(signal.cisd?.detected) && signal.entry_price > 0 && !isInvalid)
  const isWaitLtf = status === 'WAIT_LTF_CISD'
  const isC2Running = status === 'WAIT_HTF_CANDLE_CLOSE' || Boolean(signal.htf_sweep?.sweep_in_progress)
  const isC2Valid = isWaitLtf || isEntryConfirmed || Boolean(signal.htf_sweep?.detected)

  // --- 1. HTF (C2 Closure & C3 Cycle) ---
  const htfTime =
    formatJamRingkas(signal.htf_sweep?.sweep_time) ??
    extractMatch(htfDetails, /di candle\s+([^()]+?)(?:\s*\(|$)/i)

  const acuanHarga = extractMatch(htfDetails, /\(acuan\s+([^)]+)\)/i)
  let keyLevelInfo: string | null = null
  if (/\bSIBI\b/i.test(htfDetails) || signal.htf_sweep?.fvg?.type?.toUpperCase() === 'SIBI') {
    keyLevelInfo = acuanHarga ? `Key level: IRL (SIBI · acuan ${acuanHarga})` : 'Key level: IRL (SIBI)'
  } else if (/\bBISI\b/i.test(htfDetails) || signal.htf_sweep?.fvg?.type?.toUpperCase() === 'BISI') {
    keyLevelInfo = acuanHarga ? `Key level: IRL (BISI · acuan ${acuanHarga})` : 'Key level: IRL (BISI)'
  } else if (/swing high/i.test(htfDetails)) {
    keyLevelInfo = acuanHarga
      ? `Key level: ERL (Swing High · acuan ${acuanHarga})`
      : 'Key level: ERL (Swing High)'
  } else if (/swing low/i.test(htfDetails)) {
    keyLevelInfo = acuanHarga
      ? `Key level: ERL (Swing Low · acuan ${acuanHarga})`
      : 'Key level: ERL (Swing Low)'
  }

  let htfState: Ila2StepState
  let htfHeadline: string
  const htfExtra: string[] = []

  if (isInvalid) {
    htfState = 'invalid'
    htfHeadline = htfTime
      ? `C2 close candle ${htfTime} — C3 selesai tanpa setup (Invalid)`
      : 'C3 sudah close tanpa setup (Invalid)'
  } else if (isC2Valid) {
    htfState = 'done'
    htfHeadline = htfTime ? `C2 valid — close candle ${htfTime}` : 'C2 valid (closure terkonfirmasi)'
    if (keyLevelInfo) htfExtra.push(keyLevelInfo)
    if (isWaitLtf) {
      htfExtra.push(`C3 ${htfLabel} sedang berjalan di dalam cycle`)
    }
  } else if (isC2Running) {
    htfState = 'active'
    htfHeadline = 'Candle C2 berjalan menyentuh acuan (belum close)'
    if (keyLevelInfo) htfExtra.push(keyLevelInfo)
  } else {
    htfState = 'active'
    if (/konflik arah/i.test(summaryText)) {
      htfHeadline = 'Konflik arah pada C2 (bearish & bullish sekaligus) — dilewati'
    } else if (/di luar cycle/i.test(summaryText)) {
      htfHeadline = 'C2/C3 di luar time cycle — menunggu cycle baru'
    } else {
      htfHeadline = 'Menunggu C2 closure pada key level (ERL/IRL)'
    }
    if (keyLevelInfo) htfExtra.push(keyLevelInfo)
  }

  const htfSubsteps: Ila2Substep[] = []
  if (isInvalid) {
    htfSubsteps.push(
      {
        id: 'htf-key-level',
        label: 'Key Level HTF',
        detail: keyLevelInfo ? keyLevelInfo.replace(/^Key level:\s*/i, '') : `Key level ${htfLabel} tersentuh`,
        state: 'done',
      },
      {
        id: 'htf-c2-close',
        label: 'C2 Closure & C3',
        detail: htfTime ? `C2 close ${htfTime} · C3 selesai tanpa setup` : 'C3 selesai tanpa konfirmasi',
        state: 'invalid',
      },
    )
  } else if (isC2Valid) {
    htfSubsteps.push(
      {
        id: 'htf-key-level',
        label: 'Key Level HTF',
        detail: keyLevelInfo ? keyLevelInfo.replace(/^Key level:\s*/i, '') : `Key level ${htfLabel} terkonfirmasi`,
        state: 'done',
      },
      {
        id: 'htf-c2-close',
        label: 'C2 Closure',
        detail: htfTime
          ? `Close valid ${htfTime}${isWaitLtf ? ` · C3 ${htfLabel} berjalan` : ''}`
          : `C2 valid${isWaitLtf ? ` · C3 ${htfLabel} berjalan` : ''}`,
        state: 'done',
      },
    )
  } else if (isC2Running) {
    htfSubsteps.push(
      {
        id: 'htf-key-level',
        label: 'Key Level HTF',
        detail: keyLevelInfo
          ? `${keyLevelInfo.replace(/^Key level:\s*/i, '')} tersentuh`
          : `Harga sedang menyentuh key level ${htfLabel}`,
        state: 'done',
      },
      {
        id: 'htf-c2-close',
        label: 'C2 Closure',
        detail: `Menunggu candle C2 ${htfLabel} close valid`,
        state: 'active',
      },
    )
  } else {
    htfSubsteps.push(
      {
        id: 'htf-key-level',
        label: 'Key Level HTF',
        detail: keyLevelInfo
          ? `Pantau ${keyLevelInfo.replace(/^Key level:\s*/i, '')}`
          : `Menunggu harga menyentuh ERL/IRL ${htfLabel} di dalam cycle`,
        state: 'active',
      },
      {
        id: 'htf-c2-close',
        label: 'C2 Closure',
        detail: `Menunggu candle C2 ${htfLabel} close valid`,
        state: 'pending',
      },
    )
  }

  // --- 2. LTF (ERL LTF & CISD Model 1 / 2 / 3) ---
  const cisdLabel = cisdName(signal.direction, cisdDetails)
  const keyLevelLtf = extractMatch(cisdDetails, /key level\s+((?:swing high|swing low)\s+[\d.,]+)/i)
  const breakTime =
    formatJamRingkas(signal.cisd?.break_time) ??
    extractMatch(cisdDetails, /pada\s+([^;]+?)(?:;|$)/i)
  const unsweptMatch = cisdDetails.match(
    /(?:dasar|puncak)\s+sapuan\s+(-?[\d.,]+)\s+belum menyentuh\s+(swing high|swing low)\s+(-?[\d.,]+)/i,
  )
  const waitBodyBreak = /menunggu close body menembus level CISD/i.test(cisdDetails)
  const isBullishDir = cisdLabel === '+CISD' || signal.direction === 'BUY'

  let ltfState: Ila2StepState = 'pending'
  let erlStatus = 'Menunggu C2 HTF valid'
  let cisdStatus = 'Menunggu fase LTF aktif'
  let erlSubState: Ila2StepState = 'pending'
  let cisdSubState: Ila2StepState = 'pending'

  if (isInvalid) {
    ltfState = 'invalid'
    erlSubState = 'invalid'
    cisdSubState = 'invalid'
    const invalidText = `${signal.summary ?? ''} ${signal.next_action ?? ''}`
    if (/(?:high|low)\s+c2.*tersentuh/i.test(invalidText)) {
      erlStatus = 'Setup batal — High/Low C2 tersentuh selama C3'
      cisdStatus = 'CISD setelah sentuhan tidak dipakai'
    } else {
      erlStatus = 'Setup dibatalkan — C3 HTF sudah close'
      cisdStatus = 'Tidak ada konfirmasi CISD dalam masa C3'
    }
  } else if (isEntryConfirmed) {
    ltfState = 'done'
    erlSubState = 'done'
    cisdSubState = 'done'
    if (/KONDISI_1|model\s*1\b/i.test(cisdDetails)) {
      erlStatus = keyLevelLtf
        ? `Swept ERL LTF valid terkena wick (${keyLevelLtf})`
        : 'Swept ERL LTF valid terkena wick'
      cisdStatus = `${cisdLabel} Model 1 (ERL valid + wick)${breakTime ? ` · close ${breakTime}` : ''}`
    } else if (/KONDISI_2|model\s*2\b/i.test(cisdDetails)) {
      erlStatus = keyLevelLtf
        ? `ERL LTF FTM terbentuk (${keyLevelLtf}) — terkonfirmasi iFVG`
        : 'ERL LTF FTM terbentuk — terkonfirmasi iFVG'
      cisdStatus = `${cisdLabel} Model 2 (FTM + iFVG)${breakTime ? ` · close ${breakTime}` : ''}`
    } else if (/KONDISI_3|model\s*3\b/i.test(cisdDetails)) {
      erlStatus = keyLevelLtf
        ? `ERL LTF FTM terbentuk (${keyLevelLtf}) — terkonfirmasi SWL/SWH FTM`
        : 'ERL LTF FTM terbentuk — terkonfirmasi SWL/SWH FTM'
      cisdStatus = `${cisdLabel} Model 3 (FTM + SWL/SWH FTM)${breakTime ? ` · close ${breakTime}` : ''}`
    } else {
      erlStatus = keyLevelLtf ? `ERL LTF terkonfirmasi (${keyLevelLtf})` : 'ERL LTF terkonfirmasi'
      cisdStatus = `${cisdLabel} terkonfirmasi${breakTime ? ` · close ${breakTime}` : ''}`
    }
  } else if (isWaitLtf) {
    ltfState = 'active'
    const hasUnswept = Boolean(unsweptMatch)
    const hasKeyUnmet =
      hasUnswept ||
      /valid tapi belum terkena wick/i.test(cisdDetails) ||
      /belum iFVG/i.test(cisdDetails) ||
      /menunggu SW[LH]\s*FTM|tanpa iFVG.*menunggu/i.test(cisdDetails) ||
      /belum ada swing/i.test(cisdDetails)

    if (hasUnswept && unsweptMatch) {
      // Bersihkan angka negatif sisa log mirror lama (jika sinyal lama belum di-refresh engine baru).
      const rawSweep = unsweptMatch[1]?.replace(/^-/, '') ?? ''
      const rawKey = unsweptMatch[3]?.replace(/^-/, '') ?? ''
      const sweepNum = Number.parseFloat(rawSweep)
      const keyNum = Number.parseFloat(rawKey)
      const fmtVal = (n: number, fallback: string) =>
        Number.isFinite(n) ? (n >= 50 ? n.toFixed(2) : n.toFixed(5)) : fallback
      const targetSwingLabel = isBullishDir ? 'Swing Low' : 'Swing High'
      erlSubState = 'active'
      erlStatus = `Belum menyentuh ${targetSwingLabel} ${fmtVal(keyNum, rawKey)} (sapuan ${fmtVal(sweepNum, rawSweep)})`
      cisdSubState = 'pending'
      cisdStatus = waitBodyBreak
        ? `Menunggu sapuan ${targetSwingLabel} lalu close body ${cisdLabel}`
        : `Menunggu sapuan ${targetSwingLabel} lebih dulu sebelum ${cisdLabel} sah`
    } else if (/valid tapi belum terkena wick/i.test(cisdDetails)) {
      erlSubState = 'active'
      erlStatus = 'ERL LTF valid — menunggu wick menyentuh level'
      cisdSubState = 'pending'
      cisdStatus = `Menunggu ${cisdLabel} Model 1 setelah wick menyentuh ERL LTF`
    } else if (/belum iFVG/i.test(cisdDetails)) {
      erlSubState = 'active'
      erlStatus = 'FTM terbentuk — menunggu iFVG terkonfirmasi'
      cisdSubState = 'pending'
      cisdStatus = `Menunggu ${cisdLabel} Model 2 setelah iFVG terkonfirmasi`
    } else if (/SW[LH]\s*FTM terpenuhi/i.test(cisdDetails)) {
      erlSubState = 'done'
      erlStatus = isBullishDir
        ? 'SWH FTM terpenuhi (Model 3)'
        : 'SWL FTM terpenuhi (Model 3)'
      cisdSubState = 'active'
      cisdStatus = `Menunggu close body ${cisdLabel} menembus level CISD`
    } else if (/menunggu SW[LH]\s*FTM|tanpa iFVG/i.test(cisdDetails)) {
      erlSubState = 'active'
      erlStatus = 'FTM terbentuk (tanpa iFVG) — menunggu SWL/SWH FTM'
      cisdSubState = 'pending'
      cisdStatus = `Menunggu ${cisdLabel} Model 3 setelah SWL/SWH FTM terpenuhi`
    } else if (/belum ada swing/i.test(cisdDetails)) {
      erlSubState = 'active'
      erlStatus = isBullishDir
        ? 'Menunggu terbentuknya Swing Low LTF'
        : 'Menunggu terbentuknya Swing High LTF'
      cisdSubState = 'pending'
      cisdStatus = `Menunggu terbentuknya ${isBullishDir ? 'Swing Low' : 'Swing High'} LTF lebih dulu`
    } else if (waitBodyBreak && !hasKeyUnmet) {
      erlSubState = 'done'
      erlStatus = 'Syarat ERL LTF terpenuhi'
      cisdSubState = 'active'
      cisdStatus =
        signal.cisd && signal.cisd.cisd_level > 0
          ? `Menunggu close body ${cisdLabel} menembus level CISD`
          : `Menunggu ${cisdLabel} terkonfirmasi`
    } else {
      erlSubState = 'active'
      erlStatus = 'Sedang memantau sweep ERL LTF / FTM'
      cisdSubState = 'pending'
      cisdStatus =
        signal.cisd && signal.cisd.cisd_level > 0
          ? `Menunggu syarat ERL LTF lalu close body ${cisdLabel}`
          : `Menunggu syarat ERL LTF sebelum ${cisdLabel} sah`
    }
  }

  const ltfSubsteps: Ila2Substep[] = [
    {
      id: 'ltf-erl',
      label: 'ERL LTF / FTM',
      detail: erlStatus,
      state: erlSubState,
    },
    {
      id: 'ltf-cisd',
      label: `Break Body ${cisdLabel}`,
      detail: cisdStatus,
      state: cisdSubState,
    },
  ]

  // --- 3. Entry ---
  let entryState: Ila2StepState
  let entryHeadline: string
  let entryNote: string | undefined

  if (isInvalid) {
    entryState = 'invalid'
    entryHeadline = 'Belum ada (Setup invalid)'
    entryNote = `C3 ${htfLabel} sudah close sebelum CISD ${ltfLabel} terkonfirmasi.`
  } else if (isEntryConfirmed && signal.entry_price > 0) {
    entryState = 'done'
    entryHeadline = 'Entry terkonfirmasi'
  } else {
    entryState = 'pending'
    entryHeadline = 'Belum ada'
    entryNote = isWaitLtf
      ? `Menunggu konfirmasi ${cisdLabel} di ${ltfLabel}.`
      : `Menunggu C2 ${htfLabel} valid dan konfirmasi CISD di ${ltfLabel}.`
  }

  // Ringkasan "Langkah Berikutnya" yang singkat & fokus pada sub-step aktif.
  // Status REJECTED/custom tetap menampilkan next_action asli dari server/engine.
  let nextStepSummary: string | null = null
  if (status === 'WAIT_HTF_SWEEP') {
    nextStepSummary = `Pantau sentuhan key level ERL/IRL di ${htfLabel} dalam time cycle.`
  } else if (status === 'WAIT_HTF_CANDLE_CLOSE') {
    nextStepSummary = `Tunggu candle C2 ${htfLabel} close valid di area key level.`
  } else if (status === 'WAIT_LTF_CISD') {
    const activeParts: string[] = []
    if (erlSubState === 'active') activeParts.push(erlStatus)
    if (cisdSubState === 'active') activeParts.push(cisdStatus)
    nextStepSummary =
      activeParts.length > 0
        ? `Di ${ltfLabel} (${cisdLabel}): ${activeParts.join(' · ')}.`
        : `Tunggu konfirmasi ${cisdLabel} di ${ltfLabel}.`
  } else if (status === 'READY_TO_ENTRY' || status === 'OPPORTUNITY') {
    nextStepSummary = `Setup ${cisdLabel} terkonfirmasi di ${ltfLabel} — siap eksekusi.`
  } else if (isInvalid) {
    nextStepSummary = `C3 ${htfLabel} selesai tanpa konfirmasi CISD ${ltfLabel}. Tunggu cycle berikutnya.`
  }

  const completedSteps =
    (htfState === 'done' ? 1 : 0) +
    (ltfState === 'done' ? 1 : 0) +
    (entryState === 'done' ? 1 : 0)

  return {
    completedSteps,
    nextStepSummary,
    htf: {
      state: htfState,
      title: `HTF (${htfLabel})`,
      headline: htfHeadline,
      details: htfExtra,
      substeps: htfSubsteps,
    },
    ltf: {
      state: ltfState,
      title: `LTF (${ltfLabel})`,
      erlStatus,
      cisdStatus,
      cisdLevel: signal.cisd && signal.cisd.cisd_level > 0 ? signal.cisd.cisd_level : undefined,
      substeps: ltfSubsteps,
    },
    entry: {
      state: entryState,
      confirmed: entryState === 'done',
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

export type SignalDetailItem = {
  label: string
  text: string
}

/**
 * Memecah teks `next_action` dari engine menjadi baris-baris rapi yang mudah dibaca,
 * sekaligus membersihkan sisa angka minus/desimal berlebih dari data lama.
 */
export function formatSignalDetailItems(raw: string, digits = 2): SignalDetailItem[] {
  const trimmed = raw
    .replace(/^[⏳🔍✅❌⚡🎯📌\s]+/u, '')
    .trim()
  if (!trimmed) return []

  const isBullish = /\+CISD|bullish/i.test(trimmed)

  // Bersihkan sisa bug mirror lama pada data tersimpan (mis. "puncak sapuan -3717.31000 belum menyentuh swing high -3716.01000")
  let cleaned = trimmed
  if (isBullish) {
    cleaned = cleaned
      .replace(/puncak sapuan\s*-(\d+(?:\.\d+)?)/gi, (_, n: string) => `dasar sapuan ${n}`)
      .replace(/swing high\s*-(\d+(?:\.\d+)?)/gi, (_, n: string) => `swing low ${n}`)
      .replace(/-\s*(\d{2,}\.\d+)/g, '$1')
  }

  // Rapikan angka desimal berlebih (.31000 -> sesuai presisi pair)
  cleaned = cleaned.replace(/\b(\d+\.\d{3,})\b/g, (match) => {
    const num = Number(match)
    if (!Number.isFinite(num) || num <= 0) return match
    return formatPrice(num, digits)
  })

  // Pecah berdasarkan ';' atau '. ' (titik desimal tidak diikuti spasi)
  const rawClauses = cleaned
    .split(/(?:;\s*|\.\s+)/)
    .map((part) => part.replace(/\.+$/, '').trim())
    .filter(Boolean)

  return rawClauses.map((clause) => {
    const capitalized = clause.charAt(0).toUpperCase() + clause.slice(1)
    if (/^c[23]\b|cycle/i.test(clause)) {
      return { label: 'Cycle', text: capitalized }
    }
    if (/^[+-]?cisd\b/i.test(clause)) {
      return { label: 'CISD', text: capitalized }
    }
    if (/^menunggu\b/i.test(clause)) {
      return { label: 'Syarat', text: capitalized }
    }
    if (/sapuan|swing|fvg|sibi|bisi|erl|irl/i.test(clause)) {
      return { label: 'Sapuan', text: capitalized }
    }
    return { label: 'Info', text: capitalized }
  })
}
