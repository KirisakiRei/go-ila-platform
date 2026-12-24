import { defineConfig, type Plugin } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

/**
 * Rewrite rute /app dan /app/* ke app.html pada Vite dev & preview server,
 * menyamai aturan produksi (Caddy/Nginx) agar panel pelanggan & admin tidak
 * jatuh ke index.html (situs publik).
 */
function appSpaRewrite(): Plugin {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    const raw = req.url ?? ''
    const [pathname] = raw.split('?')
    if (
      (pathname === '/app' || pathname.startsWith('/app/')) &&
      !/\.[a-zA-Z0-9]+$/.test(pathname)
    ) {
      req.url = '/app.html'
    }
    next()
  }
  return {
    name: 'ila-app-spa-rewrite',
    configureServer(server) {
      server.middlewares.use(rewrite)
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewrite)
    },
  }
}

/**
 * Alias @/ menunjuk ke src/ agar import tidak berupa rentetan ../../..
 * Proxy dev server meneruskan /api dan /health ke backend-api sehingga
 * browser tidak terkena CORS saat pengembangan lokal.
 */
export default defineConfig({
  plugins: [react(), appSpaRewrite()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
      '/health': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 600,
    // Dua entri terpisah: situs publik dan panel pelanggan. Bundel dashboard
    // tidak ikut terunduh pengunjung tanpa akun (plans/11 J5b).
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        app: fileURLToPath(new URL('./app.html', import.meta.url)),
        admin: fileURLToPath(new URL('./admin.html', import.meta.url)),
      },
      output: {
        // Vite 8 memakai rolldown; manualChunks kini hanya menerima fungsi.
        manualChunks(id: string) {
          if (id.includes('node_modules/@tanstack')) return 'query'
          if (id.includes('node_modules/react')) return 'vendor'
          return undefined
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    css: false,
  },
})
