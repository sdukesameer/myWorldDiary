import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

const INLINE_MODULE = /<script type="module">([\s\S]*?)<\/script>/g

/**
 * Serves the React plugin's inline Fast Refresh script as a file while developing.
 *
 * `netlify dev` applies the production policy from dist/_headers after a local build.
 * That blocks inline scripts, so without this React never mounts on :8888.
 */
function devScriptsAsFiles(): Plugin {
  const scripts: string[] = []
  return {
    name: 'dev-scripts-as-files',
    apply: 'serve',
    resolveId: (id) => (id.startsWith('/@inline-') ? id : undefined),
    load: (id) => (id.startsWith('/@inline-') ? scripts[Number(id.slice(9, -3))] : undefined),
    transformIndexHtml: {
      order: 'post',
      handler: (html) =>
        html.replace(INLINE_MODULE, (_, code: string) => {
          if (!scripts.includes(code)) scripts.push(code)
          return `<script type="module" src="/@inline-${scripts.indexOf(code)}.js"></script>`
        }),
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), devScriptsAsFiles()],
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
