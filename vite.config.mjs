import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'

const backend = process.env.MIRALEAF_BACKEND || 'http://localhost:3000'

// The licences of the packages the bundle is made of (bin/third-party-notices.mjs), served at /third-party-notices.txt.
const notices = {
  name: 'third-party-notices',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'third-party-notices.txt', source: fs.readFileSync(new URL('./docs/THIRD_PARTY_NOTICES.md', import.meta.url), 'utf8') })
  },
}

export default defineConfig({
  root: 'web',
  plugins: [react(), notices],
  resolve: { alias: { '@shared': fileURLToPath(new URL('./shared', import.meta.url)) } },
  build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 4000, sourcemap: false },
  server: {
    port: 5173,
    proxy: {
      '/api': backend,
      '/collab': { target: backend.replace(/^http/, 'ws'), ws: true },
      '/events': { target: backend.replace(/^http/, 'ws'), ws: true },
    },
  },
})
