#!/usr/bin/env node
// Development: run the API server (with --watch) and the Vite dev server together.
import { spawn } from 'node:child_process'

const children = [
  spawn(process.execPath, ['--watch-path=lib', '--watch-path=shared', 'bin/server.mjs'], {
    stdio: 'inherit', env: { ...process.env, PORT: process.env.PORT || '3000', MIRALEAF_PUBLIC_URL: process.env.MIRALEAF_PUBLIC_URL || 'http://localhost:5173' },
  }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' }),
]
const stop = () => { for (const child of children) child.kill('SIGTERM'); process.exit(0) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
for (const child of children) child.on('exit', code => { if (code) stop() })
