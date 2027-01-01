import type { PublicLang } from '@/lib/public-lang'
import { outlineFromBlocks, parseMarkdown } from '@/pages/public/legal/markdown-parse'
import type { FaqItem } from '@/types/system'
import type { BrokerSubGuide } from './brokerGuides'
import { stripMarkdownForSearch, type HelpTopic } from './helpTopics'

export type SearchResultKind = 'topic' | 'broker' | 'faq'

export type MatchedSection = {
  id: string
  label: string
}

export type UnifiedHelpResult = {
  id: string
  kind: SearchResultKind
  score: number
  title: string
  summary: string
  href?: string
  sectionHref?: string
  matchedSection?: MatchedSection | null
  snippet: string | null
  readMinutes?: number
  metaLabel: string
  topic?: HelpTopic
  broker?: BrokerSubGuide
  faq?: FaqItem
}

export type HelpSearchOutput = {
  query: string
  tokens: string[]
  highlightTerms: string[]
  results: UnifiedHelpResult[]
  counts: {
    all: number
    topic: number
    broker: number
    faq: number
  }
}

export const POPULAR_SEARCH_CHIPS: Record<PublicLang, string[]> = {
  id: ['Telegram', 'MetaTrader 5', 'Equity Awal'],
  en: ['Telegram', 'MetaTrader 5', 'Initial Equity'],
}

/**
 * Kamus sinonim ringan dua bahasa agar pertanyaan alami user tetap menemukan
 * panduan yang tepat (misal "bot" / "notif" → "telegram", "ea" → "mt5").
 */
const SYNONYM_MAP: Record<string, string[]> = {
  telegram: ['notifikasi', 'notif', 'alert', 'alerts', 'bot', 'pesan', 'chat'],
  tele: ['telegram', 'notifikasi', 'bot'],
  tg: ['telegram', 'notifikasi'],
  bot: ['telegram', 'notifikasi', 'alert'],
  notifikasi: ['telegram', 'alert', 'alerts', 'pesan', 'bot'],
  notif: ['notifikasi', 'telegram', 'alert'],
  alert: ['telegram', 'notifikasi', 'alerts'],
  alerts: ['telegram', 'notifikasi', 'alert'],
  mt5: ['metatrader', 'ea', 'konektor', 'connector', 'desktop', 'ilaconnector', 'rekaviaconnector'],
  mt4: ['metatrader', 'metatrader 4', 'ea', 'ex4', 'mql4', 'konektor', 'connector', 'desktop', 'ilaconnector'],
  metatrader: ['mt5', 'mt4', 'ea', 'konektor', 'connector', 'desktop'],
  ea: ['mt5', 'mt4', 'metatrader', 'konektor', 'connector'],
  konektor: ['mt5', 'mt4', 'connector', 'desktop', 'offline'],
  connector: ['mt5', 'mt4', 'konektor', 'desktop', 'offline'],
  be: ['break even', 'breakeven', 'proteksi'],
  breakeven: ['break even', 'proteksi'],
  sl: ['stop loss', 'risiko', 'proteksi'],
  tp: ['take profit', 'partial', 'target'],
  lot: ['risiko', 'sizing', 'ekuitas', 'equity'],
  modal: ['equity', 'ekuitas', 'equity awal', 'saldo'],
  skip: ['tidak tereksekusi', 'terlewat', 'kendala', 'skipped'],
  skipped: ['skip', 'tidak tereksekusi', 'kendala'],
  lewat: ['terlewat', 'skip', 'tidak tereksekusi'],
  error: ['kendala', 'gagal', 'masalah', 'troubleshoot', '4014'],
  gagal: ['kendala', 'error', 'tidak tereksekusi', 'offline'],
  jam: ['zona waktu', 'wib', 'ny', 'sesi', 'timezone'],
  wib: ['zona waktu', 'ny', 'timezone', 'sesi'],
  ny: ['zona waktu', 'wib', 'timezone', 'sesi'],
  timezone: ['zona waktu', 'wib', 'ny', 'sesi'],
  bayar: ['tagihan', 'langganan', 'paket', 'kupon', 'kredit', 'billing'],
  paket: ['langganan', 'tagihan', 'upgrade', 'tier'],
  billing: ['tagihan', 'paket', 'langganan', 'invoice'],
  '2fa': ['keamanan', 'authenticator', 'kode cadangan', 'security'],
  password: ['sandi', 'keamanan', '2fa'],
  sandi: ['password', 'keamanan', '2fa'],
  ai: ['ila ai', 'limit', 'kuota', 'asisten', 'chat'],
  limit: ['kuota', 'quota', 'ila ai', 'siklus 24 jam', 'reset'],
  kuota: ['limit', 'quota', 'ila ai', 'siklus 24 jam', 'paket'],
  quota: ['limit', 'kuota', 'ila ai', 'rolling 24 hours'],
}

const STOP_WORDS = new Set([
  'yang',
  'dan',
  'di',
  'ke',
  'dari',
  'untuk',
  'cara',
  'apa',
  'bagaimana',
  'kenapa',
  'mengapa',
  'the',
  'how',
  'to',
  'what',
  'is',
  'in',
  'on',
  'for',
  'of',
  'and',
  'or',
  'a',
])

type IndexedSection = {
  id: string
  label: string
  labelNorm: string
  bodyPlain: string
  bodyNorm: string
}

/** Normalisasi teks pencarian: huruf kecil, tanpa diakritik, tanda baca jadi spasi. */
export function normalizeSearchText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Memecah query menjadi token bermakna dan menyertakan ekspansi sinonim. */
export function parseQueryTokens(rawQuery: string): {
  phrase: string
  tokens: string[]
  synonyms: string[]
} {
  const phrase = normalizeSearchText(rawQuery)
  if (!phrase) return { phrase: '', tokens: [], synonyms: [] }

  const rawTokens = phrase.split(/\s+/).filter(Boolean)
  const filtered = rawTokens.filter((t) => !STOP_WORDS.has(t) || rawTokens.length === 1)
  const tokens = [...new Set(filtered.length > 0 ? filtered : rawTokens)]

  const synSet = new Set<string>()
  for (const token of tokens) {
    const mapped = SYNONYM_MAP[token]
    if (!mapped) continue
    for (const s of mapped) {
      const norm = normalizeSearchText(s)
      if (norm && !tokens.includes(norm)) synSet.add(norm)
    }
  }
  return { phrase, tokens, synonyms: [...synSet] }
}

/** Jarak edit Levenshtein terbatas maksimal 1 agar typo 1 huruf pada kata panjang tetap cocok. */
function isWithinEditDistanceOne(a: string, b: string): boolean {
  if (a === b) return true
  const la = a.length
  const lb = b.length
  if (Math.abs(la - lb) > 1) return false

  let i = 0
  let j = 0
  let edits = 0
  while (i < la && j < lb) {
    if (a[i] === b[j]) {
      i++
      j++
    } else {
      edits++
      if (edits > 1) return false
      if (la > lb) i++
      else if (lb > la) j++
      else {
        i++
        j++
      }
    }
  }
  if (i < la || j < lb) edits++
  return edits <= 1
}

function tokenMatchesText(token: string, normalizedText: string, words: string[]): 'exact' | 'prefix' | 'fuzzy' | null {
  if (!token || !normalizedText) return null
  if (normalizedText.includes(token)) return 'exact'
  if (token.length >= 3) {
    for (const w of words) {
      if (w.startsWith(token)) return 'prefix'
    }
  }
  if (token.length >= 5) {
    for (const w of words) {
      if (w.length >= 4 && isWithinEditDistanceOne(token, w)) return 'fuzzy'
    }
  }
  return null
}

/** Memecah artikel markdown menjadi daftar bagian H2 dengan ID yang 100% sama dengan MarkdownView. */
function extractSections(contentMd: string): IndexedSection[] {
  const blocks = parseMarkdown(contentMd)
  const outline = outlineFromBlocks(blocks)
  const lines = contentMd.replace(/\r\n/g, '\n').split('\n')

  const headingIndices: { lineIdx: number; label: string }[] = []
  lines.forEach((line, idx) => {
    const m = line.match(/^##\s+(.+)$/)
    const label = m?.[1]?.trim()
    if (label) headingIndices.push({ lineIdx: idx, label })
  })

  return headingIndices.map((h, idx) => {
    const endLine = headingIndices[idx + 1]?.lineIdx ?? lines.length
    const sectionBody = stripMarkdownForSearch(lines.slice(h.lineIdx + 1, endLine).join('\n'))
    const id = outline[idx]?.id ?? ''
    return {
      id,
      label: h.label,
      labelNorm: normalizeSearchText(h.label),
      bodyPlain: sectionBody,
      bodyNorm: normalizeSearchText(sectionBody),
    }
  })
}

function buildSnippet(plainText: string, terms: string[]): string | null {
  if (!plainText) return null
  const lower = plainText.toLowerCase()
  let bestIdx = -1
  let bestLen = 0

  for (const term of terms) {
    if (!term) continue
    const idx = lower.indexOf(term.toLowerCase())
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx
      bestLen = term.length
    }
  }

  if (bestIdx === -1) return null

  const start = Math.max(0, bestIdx - 52)
  const end = Math.min(plainText.length, bestIdx + bestLen + 104)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < plainText.length ? '…' : ''
  return `${prefix}${plainText.slice(start, end).trim()}${suffix}`
}

function scoreField(
  textNorm: string,
  phrase: string,
  tokens: string[],
  synonyms: string[],
  weights: { phrase: number; token: number; fuzzy: number; synonym: number },
): { score: number; matchedPrimary: Set<string>; matchedSynonym: boolean } {
  if (!textNorm) return { score: 0, matchedPrimary: new Set(), matchedSynonym: false }
  const words = textNorm.split(/\s+/).filter(Boolean)
  let score = 0
  const matchedPrimary = new Set<string>()
  let matchedSynonym = false

  if (phrase.length >= 2 && textNorm.includes(phrase)) {
    score += weights.phrase
  }

  for (const token of tokens) {
    const hit = tokenMatchesText(token, textNorm, words)
    if (hit === 'exact' || hit === 'prefix') {
      score += weights.token
      matchedPrimary.add(token)
    } else if (hit === 'fuzzy') {
      score += weights.fuzzy
      matchedPrimary.add(token)
    }
  }

  for (const syn of synonyms) {
    if (textNorm.includes(syn)) {
      score += weights.synonym
      matchedSynonym = true
    }
  }

  return { score, matchedPrimary, matchedSynonym }
}

/**
 * Menjalankan pencarian terpadu lintas Panduan Utama, Panduan Koneksi Broker, dan FAQ
 * dengan bobot relevansi, pencocokan multi-token, sinonim, dan tautan langsung ke sub-bagian.
 */
export function searchHelpCenter(params: {
  query: string
  topics: HelpTopic[]
  brokerGuides: BrokerSubGuide[]
  faqs: FaqItem[]
  basePath: string
  lang: PublicLang
}): HelpSearchOutput {
  const { query, topics, brokerGuides, faqs, basePath, lang } = params
  const isEN = lang === 'en'
  const { phrase, tokens, synonyms } = parseQueryTokens(query)

  if (!phrase) {
    return {
      query,
      tokens: [],
      highlightTerms: [],
      results: [],
      counts: { all: 0, topic: 0, broker: 0, faq: 0 },
    }
  }

  const highlightTerms = [...new Set([phrase, ...tokens, ...synonyms].filter((t) => t.length >= 2))]
  const results: UnifiedHelpResult[] = []

  // 1. Panduan Utama
  for (const topic of topics) {
    const titleNorm = normalizeSearchText(topic.title)
    const summaryNorm = normalizeSearchText(topic.summary)
    const keywordsNorm = normalizeSearchText(topic.keywords.join(' '))
    const highlightsNorm = normalizeSearchText(topic.highlights.join(' '))
    const plainBody = stripMarkdownForSearch(topic.contentMd)
    const bodyNorm = normalizeSearchText(plainBody)
    const sections = extractSections(topic.contentMd)

    const sTitle = scoreField(titleNorm, phrase, tokens, synonyms, {
      phrase: 120,
      token: 52,
      fuzzy: 30,
      synonym: 16,
    })
    const sKeywords = scoreField(keywordsNorm, phrase, tokens, synonyms, {
      phrase: 72,
      token: 36,
      fuzzy: 20,
      synonym: 14,
    })
    const sSummary = scoreField(summaryNorm, phrase, tokens, synonyms, {
      phrase: 56,
      token: 24,
      fuzzy: 14,
      synonym: 10,
    })
    const sHighlights = scoreField(highlightsNorm, phrase, tokens, synonyms, {
      phrase: 44,
      token: 20,
      fuzzy: 12,
      synonym: 8,
    })
    const sBody = scoreField(bodyNorm, phrase, tokens, synonyms, {
      phrase: 36,
      token: 14,
      fuzzy: 8,
      synonym: 6,
    })

    // Evaluasi setiap sub-bagian H2 untuk deep-link langsung
    let bestSection: IndexedSection | null = null
    let bestSectionScore = 0
    for (const sec of sections) {
      const hHit = scoreField(sec.labelNorm, phrase, tokens, synonyms, {
        phrase: 85,
        token: 44,
        fuzzy: 22,
        synonym: 12,
      })
      const bHit = scoreField(sec.bodyNorm, phrase, tokens, synonyms, {
        phrase: 28,
        token: 12,
        fuzzy: 6,
        synonym: 5,
      })
      const secScore = hHit.score + bHit.score
      if (secScore > bestSectionScore) {
        bestSectionScore = secScore
        bestSection = sec
      }
    }

    const matchedTokens = new Set<string>([
      ...sTitle.matchedPrimary,
      ...sKeywords.matchedPrimary,
      ...sSummary.matchedPrimary,
      ...sHighlights.matchedPrimary,
      ...sBody.matchedPrimary,
    ])
    const anySynonym =
      sTitle.matchedSynonym ||
      sKeywords.matchedSynonym ||
      sSummary.matchedSynonym ||
      sHighlights.matchedSynonym ||
      sBody.matchedSynonym

    // Query 2 kata wajib cocok semua token (presisi tinggi, misal "Equity Awal").
    // Query 3+ kata butuh minimal 2/3 token cocok.
    const coverage = tokens.length > 0 ? matchedTokens.size / tokens.length : 0
    if (matchedTokens.size === 0 && !anySynonym) continue
    if (tokens.length === 2 && coverage < 1) continue
    if (tokens.length >= 3 && coverage < 0.66) continue

    let totalScore =
      sTitle.score +
      sKeywords.score +
      sSummary.score +
      sHighlights.score +
      sBody.score +
      Math.min(bestSectionScore, 95)

    // Bonus bila seluruh token query cocok sekaligus
    if (coverage === 1) totalScore += 35

    const snippetSource = bestSection?.bodyPlain || plainBody
    const snippet =
      buildSnippet(snippetSource, [phrase, ...tokens]) ??
      buildSnippet(plainBody, [phrase, ...tokens]) ??
      buildSnippet(snippetSource, synonyms)

    const matchedSection: MatchedSection | null =
      bestSection && bestSection.id && bestSectionScore >= 24
        ? { id: bestSection.id, label: bestSection.label }
        : null

    const href = `${basePath}/${topic.slug}`
    results.push({
      id: `topic-${topic.slug}`,
      kind: 'topic',
      score: totalScore,
      title: topic.title,
      summary: topic.summary,
      href,
      sectionHref: matchedSection ? `${href}#${matchedSection.id}` : href,
      matchedSection,
      snippet,
      readMinutes: topic.readMinutes,
      metaLabel: topic.menuPath ?? '',
      topic,
    })
  }

  // 2. Panduan Koneksi Broker
  for (const guide of brokerGuides) {
    const titleNorm = normalizeSearchText(`${guide.name} ${guide.methodLabel}`)
    const summaryNorm = normalizeSearchText(guide.summary)
    const keywordsNorm = normalizeSearchText(guide.keywords.join(' '))
    const prereqNorm = normalizeSearchText(guide.prerequisites.join(' '))
    const plainBody = stripMarkdownForSearch(guide.contentMd)
    const bodyNorm = normalizeSearchText(plainBody)
    const sections = extractSections(guide.contentMd)

    const sTitle = scoreField(titleNorm, phrase, tokens, synonyms, {
      phrase: 120,
      token: 52,
      fuzzy: 30,
      synonym: 16,
    })
    const sKeywords = scoreField(keywordsNorm, phrase, tokens, synonyms, {
      phrase: 72,
      token: 36,
      fuzzy: 20,
      synonym: 14,
    })
    const sSummary = scoreField(summaryNorm, phrase, tokens, synonyms, {
      phrase: 56,
      token: 24,
      fuzzy: 14,
      synonym: 10,
    })
    const sPrereq = scoreField(prereqNorm, phrase, tokens, synonyms, {
      phrase: 40,
      token: 18,
      fuzzy: 10,
      synonym: 8,
    })
    const sBody = scoreField(bodyNorm, phrase, tokens, synonyms, {
      phrase: 36,
      token: 14,
      fuzzy: 8,
      synonym: 6,
    })

    let bestSection: IndexedSection | null = null
    let bestSectionScore = 0
    for (const sec of sections) {
      const hHit = scoreField(sec.labelNorm, phrase, tokens, synonyms, {
        phrase: 85,
        token: 44,
        fuzzy: 22,
        synonym: 12,
      })
      const bHit = scoreField(sec.bodyNorm, phrase, tokens, synonyms, {
        phrase: 28,
        token: 12,
        fuzzy: 6,
        synonym: 5,
      })
      const secScore = hHit.score + bHit.score
      if (secScore > bestSectionScore) {
        bestSectionScore = secScore
        bestSection = sec
      }
    }

    const matchedTokens = new Set<string>([
      ...sTitle.matchedPrimary,
      ...sKeywords.matchedPrimary,
      ...sSummary.matchedPrimary,
      ...sPrereq.matchedPrimary,
      ...sBody.matchedPrimary,
    ])
    const anySynonym =
      sTitle.matchedSynonym ||
      sKeywords.matchedSynonym ||
      sSummary.matchedSynonym ||
      sPrereq.matchedSynonym ||
      sBody.matchedSynonym

    const coverage = tokens.length > 0 ? matchedTokens.size / tokens.length : 0
    if (matchedTokens.size === 0 && !anySynonym) continue
    if (tokens.length === 2 && coverage < 1) continue
    if (tokens.length >= 3 && coverage < 0.66) continue

    let totalScore =
      sTitle.score +
      sKeywords.score +
      sSummary.score +
      sPrereq.score +
      sBody.score +
      Math.min(bestSectionScore, 95)

    if (coverage === 1) totalScore += 35

    const snippetSource = bestSection?.bodyPlain || plainBody
    const snippet =
      buildSnippet(snippetSource, [phrase, ...tokens]) ??
      buildSnippet(plainBody, [phrase, ...tokens]) ??
      buildSnippet(snippetSource, synonyms)

    const matchedSection: MatchedSection | null =
      bestSection && bestSection.id && bestSectionScore >= 24
        ? { id: bestSection.id, label: bestSection.label }
        : null

    const href = `${basePath}/akun-broker/${guide.slug}`
    results.push({
      id: `broker-${guide.slug}`,
      kind: 'broker',
      score: totalScore,
      title: isEN ? `Connect ${guide.name}` : `Koneksi ${guide.name}`,
      summary: guide.summary,
      href,
      sectionHref: matchedSection ? `${href}#${matchedSection.id}` : href,
      matchedSection,
      snippet,
      readMinutes: guide.readMinutes,
      metaLabel: guide.methodLabel,
      broker: guide,
    })
  }

  // 3. Pertanyaan Umum (FAQ)
  for (const faq of faqs) {
    const qNorm = normalizeSearchText(faq.question)
    const catNorm = normalizeSearchText(faq.category)
    const plainAns = stripMarkdownForSearch(faq.answer_md)
    const aNorm = normalizeSearchText(plainAns)

    const sQ = scoreField(qNorm, phrase, tokens, synonyms, {
      phrase: 105,
      token: 46,
      fuzzy: 26,
      synonym: 14,
    })
    const sCat = scoreField(catNorm, phrase, tokens, synonyms, {
      phrase: 40,
      token: 20,
      fuzzy: 10,
      synonym: 8,
    })
    const sA = scoreField(aNorm, phrase, tokens, synonyms, {
      phrase: 42,
      token: 16,
      fuzzy: 10,
      synonym: 6,
    })

    const matchedTokens = new Set<string>([
      ...sQ.matchedPrimary,
      ...sCat.matchedPrimary,
      ...sA.matchedPrimary,
    ])
    const anySynonym = sQ.matchedSynonym || sCat.matchedSynonym || sA.matchedSynonym
    const coverage = tokens.length > 0 ? matchedTokens.size / tokens.length : 0

    if (matchedTokens.size === 0 && !anySynonym) continue
    if (tokens.length === 2 && coverage < 1) continue
    if (tokens.length >= 3 && coverage < 0.66) continue

    let totalScore = sQ.score + sCat.score + sA.score
    if (coverage === 1) totalScore += 28

    const snippet =
      buildSnippet(plainAns, [phrase, ...tokens]) ??
      buildSnippet(plainAns, synonyms) ??
      plainAns.slice(0, 140)

    results.push({
      id: `faq-${faq.id}`,
      kind: 'faq',
      score: totalScore,
      title: faq.question,
      summary: snippet,
      snippet,
      metaLabel: faq.category,
      faq,
    })
  }

  results.sort((a, b) => b.score - a.score)

  let topicCount = 0
  let brokerCount = 0
  let faqCount = 0
  for (const r of results) {
    if (r.kind === 'topic') topicCount++
    else if (r.kind === 'broker') brokerCount++
    else faqCount++
  }

  return {
    query,
    tokens,
    highlightTerms,
    results,
    counts: {
      all: results.length,
      topic: topicCount,
      broker: brokerCount,
      faq: faqCount,
    },
  }
}

/** Membagi teks menjadi potongan biasa & potongan cocok untuk disorot dengan <mark>. */
export function splitHighlightSegments(
  text: string,
  terms: string[],
): { text: string; match: boolean }[] {
  if (!text || terms.length === 0) return [{ text, match: false }]
  const escaped = terms
    .filter((t) => t.trim().length >= 2)
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (escaped.length === 0) return [{ text, match: false }]

  const regex = new RegExp(`(${escaped.join('|')})`, 'gi')
  const parts = text.split(regex)
  const out: { text: string; match: boolean }[] = []
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (!part) continue
    out.push({ text: part, match: i % 2 === 1 })
  }
  return out
}
