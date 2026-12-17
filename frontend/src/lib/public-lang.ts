import { useSyncExternalStore } from 'react'

export type PublicLang = 'en' | 'id'

export const PUBLIC_LANG_STORAGE_KEY = 'ila_public_lang'
const DEFAULT_PUBLIC_LANG: PublicLang = 'en'

const listeners = new Set<() => void>()

function readStoredLang(): PublicLang {
  try {
    const raw = window.localStorage.getItem(PUBLIC_LANG_STORAGE_KEY)
    if (raw === 'id' || raw === 'en') return raw
  } catch {
    // Ignore storage access errors in private browsing or restricted environments.
  }
  return DEFAULT_PUBLIC_LANG
}

let currentLang: PublicLang = typeof window !== 'undefined' ? readStoredLang() : DEFAULT_PUBLIC_LANG

function syncDocumentLang(lang: PublicLang) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang
  }
}

if (typeof window !== 'undefined') {
  syncDocumentLang(currentLang)
  window.addEventListener('storage', (event) => {
    if (event.key !== PUBLIC_LANG_STORAGE_KEY) return
    const next = readStoredLang()
    if (next !== currentLang) {
      currentLang = next
      syncDocumentLang(next)
      listeners.forEach((fn) => fn())
    }
  })
}

export function getPublicLang(): PublicLang {
  return currentLang
}

export function setPublicLang(next: PublicLang) {
  if (next === currentLang) return
  currentLang = next
  try {
    window.localStorage.setItem(PUBLIC_LANG_STORAGE_KEY, next)
  } catch {
    // Ignore storage write errors.
  }
  syncDocumentLang(next)
  listeners.forEach((fn) => fn())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Shared EN/ID language state synced across public and auth bundles via localStorage. */
export function usePublicLang(): [PublicLang, (next: PublicLang) => void] {
  const lang = useSyncExternalStore(subscribe, getPublicLang, () => DEFAULT_PUBLIC_LANG)
  return [lang, setPublicLang]
}

/** Pick copy by active language without adding an i18n runtime. */
export function pickLang<T>(lang: PublicLang, en: T, id: T): T {
  return lang === 'en' ? en : id
}
