'use client'

import { useState, type CSSProperties, type Ref } from 'react'
import { ArrowRight, Plus } from 'lucide-react'
import { Link } from '@/lib/router-compat'
import { pickLang, type PublicLang } from '@/lib/public-lang'
import { cn } from '@/lib/utils'

export type PublicFaqItem = {
  question: string
  answer: string
}

const ACCORDION_EASE: CSSProperties = {
  transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)',
}

/**
 * PublicFaqAccordion merender section FAQ editorial 12 kolom dengan accordion
 * aksesibel. Dipakai bersama oleh /fitur dan /harga agar gaya & interaksi seragam.
 */
export function PublicFaqAccordion({
  id = 'faq',
  title,
  description,
  items,
  lang,
  defaultOpenIndex = 0,
  sectionRef,
  leftStyle,
  rightStyle,
  maxWidthClass = 'max-w-[1360px]',
  idPrefix = 'faq',
}: {
  id?: string
  title: string
  description?: string
  items: ReadonlyArray<PublicFaqItem>
  lang: PublicLang
  defaultOpenIndex?: number | null
  sectionRef?: Ref<HTMLElement>
  leftStyle?: CSSProperties
  rightStyle?: CSSProperties
  maxWidthClass?: string
  idPrefix?: string
}) {
  const [openIdx, setOpenIdx] = useState<number | null>(
    defaultOpenIndex !== null && items.length > 0 ? defaultOpenIndex : null,
  )

  if (items.length === 0) return null

  return (
    <section id={id} ref={sectionRef} className="border-t border-zinc-200/80 bg-[#f5f5f7]">
      <div
        className={cn(
          'mx-auto w-full px-4 py-16 sm:px-6 sm:py-24 lg:px-10',
          maxWidthClass,
        )}
      >
        <div className="grid items-start gap-10 lg:grid-cols-12 lg:gap-16">
          <div className="lg:col-span-4" style={leftStyle}>
            <h2 className="text-[30px] font-semibold leading-[1.12] tracking-[-0.03em] text-[#09090b] sm:text-[36px]">
              {title}
            </h2>
            {description && (
              <p className="mt-3 text-[14.5px] leading-relaxed text-[#52525b]">{description}</p>
            )}
            <Link
              to="/bantuan"
              className="mt-6 inline-flex items-center gap-1.5 rounded-full border border-zinc-300 bg-white px-4 py-2 text-[13px] font-medium text-[#09090b] press hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
            >
              {pickLang(lang, 'Open Help Center', 'Buka Pusat Bantuan')}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div
            className="divide-y divide-zinc-300/80 border-y border-zinc-300/80 lg:col-span-8"
            style={rightStyle}
          >
            {items.map((item, idx) => {
              const isOpen = openIdx === idx
              const panelId = `${idPrefix}-panel-${idx}`
              const buttonId = `${idPrefix}-trigger-${idx}`
              return (
                <div key={item.question}>
                  <h3>
                    <button
                      id={buttonId}
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setOpenIdx(isOpen ? null : idx)}
                      className="flex w-full items-center justify-between gap-6 py-5 text-left text-[15.5px] font-semibold tracking-tight text-[#09090b] transition-colors hover:text-[#3f3f46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
                    >
                      <span>{item.question}</span>
                      <Plus
                        style={ACCORDION_EASE}
                        className={`h-4 w-4 shrink-0 text-[#52525b] transition-transform duration-200 ${
                          isOpen ? 'rotate-45 text-[#09090b]' : 'rotate-0'
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  </h3>
                  <div
                    id={panelId}
                    role="region"
                    aria-labelledby={buttonId}
                    style={ACCORDION_EASE}
                    className={`grid transition-[grid-template-rows,opacity] duration-200 ${
                      isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <p className="pb-5 pr-8 text-[14px] leading-relaxed text-[#52525b]">
                        {item.answer}
                      </p>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}
