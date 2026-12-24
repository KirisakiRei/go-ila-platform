'use client'

import { HelpCenterView } from '@/features/help/HelpCenterView'

/**
 * HelpCenterPage adalah pusat bantuan publik.
 * Rute: `/bantuan`, `/bantuan/:topik`, dan `/bantuan/zona-waktu`.
 */
export default function HelpCenterPage() {
  return <HelpCenterView surface="public" />
}
