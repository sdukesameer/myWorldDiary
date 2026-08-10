import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
  server: {
    // Bound to all interfaces so the dev server is reachable from your phone
    // on the same Wi-Fi — see "Testing on your phone" in the README.
    host: '0.0.0.0',
    port: 5173,
    /**
     * Forwards the API to `netlify dev`.
     *
     * Vite serves the SPA but knows nothing about Netlify Functions, so on this
     * port /api/login used to 404 and the passcode screen reported the correct
     * passcode as wrong. `netlify dev` puts everything on :8888 — but Vite
     * prints :5173 in the terminal, and that is the URL people click.
     *
     * With this, both ports behave identically: :8888 routes to the functions
     * itself, and :5173 hands /api straight over to it. The rewrite is a no-op
     * path-wise; it exists only to cross processes.
     */
    proxy: {
      '/api': { target: 'http://127.0.0.1:8888' },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          // maplibre-gl is ~800KB; splitting it lets the passcode gate and
          // shell paint before the map engine finishes downloading.
          maplibre: ['maplibre-gl'],
        },
      },
    },
  },
})
