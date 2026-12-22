import { HelpCenterView } from '@/features/help/HelpCenterView'
import { useTour } from '@/features/tour'

/** Halaman Pusat Bantuan di dalam dashboard pelanggan (`/app/panduan`). */
export default function HelpPage() {
  const { startTour } = useTour()
  return <HelpCenterView surface="app" onStartTour={startTour} />
}
