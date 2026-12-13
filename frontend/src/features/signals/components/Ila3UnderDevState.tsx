import { Wrench } from 'lucide-react'
import { Button, Card, CardContent } from '@/components/ui'

/**
 * Panel status seragam untuk tab ILA 3.0 ketika flag ILA3_UNDER_DEVELOPMENT aktif.
 * Dipakai bersama di tampilan desktop dan mobile agar tidak ada UI cycle/radar/posisi
 * yang bocor pada akun pengguna maupun admin.
 */
export function Ila3UnderDevState({
  onBackToIla2,
  id,
  labelledBy,
}: {
  onBackToIla2: () => void
  id?: string
  labelledBy?: string
}) {
  return (
    <div id={id} role="tabpanel" aria-labelledby={labelledBy}>
      <Card className="border-border bg-card">
        <CardContent className="flex flex-col items-center px-6 py-12 text-center sm:py-16">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-secondary/70 text-foreground">
            <Wrench className="h-5 w-5" aria-hidden="true" />
          </span>
          <h3 className="mt-4 text-base font-semibold tracking-tight text-foreground sm:text-lg">
            ILA 3.0 — Dalam Pengembangan
          </h3>
          <p className="mt-2 max-w-md text-xs leading-relaxed text-muted-foreground sm:text-sm">
            Strategi multi-timeframe ILA 3.0 sedang disempurnakan dan diuji sebelum dibuka untuk
            pelanggan paket Plus. Seluruh radar dan sinyal ILA 2.0 tetap berjalan seperti biasa.
          </p>
          <Button
            size="sm"
            variant="outline"
            className="mt-6 min-h-10 px-4 text-xs sm:text-sm"
            onClick={onBackToIla2}
          >
            Kembali ke ILA 2.0
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
