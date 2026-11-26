#!/usr/bin/env node
// Bundles ios/core/entry.js (the shared document model) into one script the app loads in JavaScriptCore:
//   node ios/build-core.mjs        → ios/Miraleaf/Resources/core.js
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const here = path.dirname(fileURLToPath(import.meta.url))
await build({
  configFile: false,
  logLevel: 'warn',
  build: {
    // A test builds it somewhere else: node ios/build-core.mjs <folder>
    outDir: process.argv[2] ? path.resolve(process.argv[2]) : path.join(here, 'Miraleaf/Resources'),
    emptyOutDir: false,
    target: 'safari16.4',
    minify: true,
    lib: { entry: path.join(here, 'core/entry.js'), formats: ['iife'], name: 'MiraleafCoreBundle', fileName: () => 'core.js' },
  },
})
// What must be evaluated before it (ios/core/prelude.js) goes beside it.
fs.copyFileSync(path.join(here, 'core/prelude.js'), path.join(process.argv[2] ? path.resolve(process.argv[2]) : path.join(here, 'Miraleaf/Resources'), 'prelude.js'))
console.log(`${process.argv[2] ? path.resolve(process.argv[2]) : 'ios/Miraleaf/Resources'}/core.js written`)
