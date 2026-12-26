#!/usr/bin/env node
// Bundles ios/core/entry.js (the shared document model) into one script the app loads in JavaScriptCore:
//   node ios/build-core.mjs        → ios/Miraleaf/Resources/core.js
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const here = path.dirname(fileURLToPath(import.meta.url))
const [folder, mode] = process.argv.slice(2)
const outDir = folder ? path.resolve(folder) : path.join(here, 'Miraleaf/Resources')
const entry = mode === '--legacy-capture' ? 'checks/capture-core.js' : 'core/entry.js'
await build({
  configFile: false,
  logLevel: 'warn',
  build: {
    // A test builds it somewhere else: node ios/build-core.mjs <folder>
    outDir,
    emptyOutDir: false,
    target: 'safari16.4',
    minify: true,
    lib: { entry: path.join(here, entry), formats: ['iife'], name: 'MiraleafCoreBundle', fileName: () => 'core.js' },
  },
})
// What must be evaluated before it (ios/core/prelude.js) goes beside it.
fs.copyFileSync(path.join(here, 'core/prelude.js'), path.join(outDir, 'prelude.js'))
console.log(`${outDir}/core.js written`)
