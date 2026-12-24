'use client'

import { useEffect, useSyncExternalStore } from 'react'

export type PublicLang = 'en' | 'id'

export const PUBLIC_LANG_STORAGE_KEY = 'ila_public_lang'
/** Default SSG memakai Bahasa Indonesia agar HTML statis langsung ramah SEO/GEO Indonesia. */
const DEFAULT_PUBLIC_LANG: PublicLang = 'id'

const listeners = new Set<() => void>()
let currentLang: PublicLang = DEFAULT_PUBLIC_LANG
let hydrated = false

function readStoredLang(): PublicLang {
  try {
    const raw = window.localStorage.getItem(PUBLIC_LANG_STORAGE_KEY)
    if (raw === 'id' || raw === 'en') return raw
  } catch {
    // Abaikan kesalahan akses storage pada mode privat.
  }
  return DEFAULT_PUBLIC_LANG
}

function syncDocumentLang(lang: PublicLang) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang
  }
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
    // Abaikan kesalahan tulis storage.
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

/**
 * State bahasa EN/ID aman untuk SSG Next.js: render awal selalu sama dengan HTML
 * statis, lalu disinkronkan dari localStorage setelah mount tanpa hydration mismatch.
 */
export function usePublicLang(): [PublicLang, (next: PublicLang) => void] {
  const lang = useSyncExternalStore(subscribe, getPublicLang, () => DEFAULT_PUBLIC_LANG)

  useEffect(() => {
    if (!hydrated) {
      hydrated = true
      const stored = readStoredLang()
      if (stored !== currentLang) {
        currentLang = stored
        syncDocumentLang(stored)
        listeners.forEach((fn) => fn())
      } else {
        syncDocumentLang(currentLang)
      }
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key !== PUBLIC_LANG_STORAGE_KEY) return
      const next = readStoredLang()
      if (next !== currentLang) {
        currentLang = next
        syncDocumentLang(next)
        listeners.forEach((fn) => fn())
      }
    }

    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  return [lang, setPublicLang]
}

export function pickLang<T>(lang: PublicLang, en: T, id: T): T {
  return lang === 'en' ? en : id
}
