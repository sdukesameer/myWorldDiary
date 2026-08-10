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
