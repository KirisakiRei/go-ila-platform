/**
 * Worker tipis di atas Cloudflare Workers Static Assets (`web/out`).
 *
 * Hanya dieksekusi untuk rute transisi `/app*`, `/daftar`, `/login`, dan proxy
 * kompatibilitas konektor (`/api/v1/connector/*`, `/api/v1/connectors/*`) via
 * `run_worker_first` di `wrangler.jsonc`. Rute lain (termasuk `/api/*` dashboard
 * lama) dilayani langsung oleh edge static assets tanpa konsumsi kuota Worker.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    // 1. Tautan & WebView lama `/app` / `/app/*` -> 301 ke subdomain dashboard `app.ilatrading.com`.
    if (url.pathname === '/app' || url.pathname.startsWith('/app/')) {
      const rest = url.pathname === '/app' ? '/' : url.pathname.slice(4)
      return Response.redirect(`https://app.ilatrading.com${rest}${url.search}`, 301)
    }

    // 2. Tautan undangan / masuk lama di apex (`/daftar`, `/login`) -> 301 ke `app.ilatrading.com`.
    if (url.pathname === '/daftar' || url.pathname === '/login') {
      return Response.redirect(`https://app.ilatrading.com${url.pathname}${url.search}`, 301)
    }

    // 3. Proxy transparan khusus protokol konektor & auto-updater lama ke `api.ilatrading.com`
    // agar EA MT5 lama (`InpServerURL=https://ilatrading.com`) serta Desktop/Android lama
    // tetap berjalan mulus dan bisa menerima pembaruan otomatis tanpa unduh manual.
    if (
      url.pathname.startsWith('/api/v1/connector/') ||
      url.pathname.startsWith('/api/v1/connectors/')
    ) {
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
