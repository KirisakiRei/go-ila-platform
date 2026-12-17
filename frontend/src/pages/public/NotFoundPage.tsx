import { Link } from 'react-router-dom'
import explorer from '@/assets/404-explorer.png'
import { pickLang, usePublicLang } from '@/lib/public-lang'

export default function NotFoundPage() {
  const [lang] = usePublicLang()
  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col items-center px-4 pb-16 pt-6 text-center sm:px-6 sm:pt-8">
      <img
        src={explorer}
        alt={pickLang(
          lang,
          'Detective hourglass inspecting a map with a magnifying glass',
          'Jam pasir berkarakter detektif sedang memeriksa peta dengan kaca pembesar',
        )}
        width={760}
        height={695}
        className="h-auto w-full max-w-[300px] select-none sm:max-w-[340px] lg:max-h-[46vh] lg:w-auto"
        decoding="async"
        fetchPriority="high"
      />

      <h1 className="mt-5 text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">
        {pickLang(lang, 'Page not found', 'Halaman ini tidak ditemukan')}
      </h1>

      <Link
        to="/"
        className="press mt-5 inline-flex items-center justify-center rounded-lg bg-[#09090b] px-5 py-2.5 text-[13px] font-medium text-white hover:bg-[#27272a]"
      >
        {pickLang(lang, 'Back to Home', 'Kembali ke beranda')}
      </Link>
    </section>
  )
}
