/**
 * Worker tipis di atas Cloudflare Workers Static Assets (`web/out`).
 *
 * Hanya dieksekusi untuk rute transisi `/app/*` dan `/api/*` (via `run_worker_first`
 * di `wrangler.jsonc`), sehingga seluruh trafik halaman publik tetap dilayani langsung
 * oleh edge static assets tanpa konsumsi kuota Worker.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    // 1. Tautan & WebView lama `/app` / `/app/*` -> 301 ke subdomain dashboard `app.ilatrading.com`.
    if (url.pathname === '/app' || url.pathname.startsWith('/app/')) {
      const rest = url.pathname === '/app' ? '/' : url.pathname.slice(4)
      return Response.redirect(`https://app.ilatrading.com${rest}${url.search}`, 301)
    }

    // 2. Proxy transparan `/api/*` ke `api.ilatrading.com` agar EA MT5 lama
    // (`InpServerURL=https://ilatrading.com`) serta auto-updater Desktop/Android lama
    // tetap berjalan mulus dan bisa menerima pembaruan otomatis tanpa unduh manual.
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const target = new URL(`${url.pathname}${url.search}`, 'https://api.ilatrading.com')
      const headers = new Headers(request.headers)
      headers.set('host', 'api.ilatrading.com')
      const proxied = new Request(target.toString(), {
        method: request.method,
        headers,
        body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
        redirect: 'manual',
      })
      return fetch(proxied)
    }

    return env.ASSETS.fetch(request)
  },
}
