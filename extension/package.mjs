// One allowlist for Load unpacked, the Safari app and the Library download.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { zipSync } from 'fflate'

const source = name => new URL(name, import.meta.url)

export async function clipperFiles() {
  const files = {}
  for (const name of ['manifest.json', 'collect.js', 'connected.html', 'connected.js', 'popup.html', 'popup.css', 'popup-lib.js',
    '_locales/en/messages.json', '_locales/zh_CN/messages.json', ...[16, 32, 48, 128].map(size => `icons/icon-${size}.png`)]) {
    files[name] = fs.readFileSync(source(name))
  }
  files.LICENSE = fs.readFileSync(source('../LICENSE'))
  // Classic worker for Safari. Bundle the same parser and capture helpers into both entry points.
  for (const name of ['background.js', 'popup.js']) {
    const result = await build({
      configFile: false, publicDir: false, envFile: false, logLevel: 'error',
      build: { write: false, minify: false, lib: { entry: fileURLToPath(source(name)), formats: ['iife'], name: 'Miraleaf' } },
    })
    files[name] = Buffer.from([].concat(result)[0].output[0].code)
  }
  return files
}

export const clipperZip = files => zipSync(files, { level: 9, mtime: new Date(2026, 0, 1) })
