// node test/ios-native-smoke.mjs (macOS, Xcode). Runs outside the simulator.
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createInterface } from 'node:readline'
import { boot } from './helpers.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-swift-'))
let server
try {
  const exe = path.join(dir, 'NativeSmoke')
  execFileSync(process.execPath, ['ios/build-core.mjs', dir])
  const tools = execFileSync('xcode-select', ['-p'], { encoding: 'utf8' }).trim()
  const macros = path.join(tools, 'Toolchains/XcodeDefault.xctoolchain/usr/lib/swift/host/plugins/libObservationMacros.dylib')
  execFileSync('xcrun', ['swiftc', ...(fs.existsSync(macros) ? ['-load-plugin-library', macros] : []), '-swift-version', '5', '-module-cache-path', path.join(dir, 'modules'),
    ...['Models', 'API', 'TexCore', 'Collab'].map(name => `ios/Miraleaf/Core/${name}.swift`),
    'ios/checks/NativeSmoke.swift', '-o', exe], { stdio: 'inherit' })
  server = await boot()
  let link
  server.server.on('upgrade', (req, socket) => {
    if (req.url.startsWith('/collab/')) link = { socket, id: req.url.split('/')[2] }
  })
  const child = spawn(exe, [server.base], {
    env: { ...process.env, HOME: dir, CFFIXED_USER_HOME: dir },
    stdio: ['ignore', 'pipe', 'inherit'], timeout: 90000,
  })
  const finished = new Promise(resolve => child.on('close', (code, signal) => resolve({ code, signal })))
  for await (const line of createInterface({ input: child.stdout })) {
    if (line === 'disconnect') {
      link.socket.destroy()
      server.docs.replace(link.id, server.docs.text(link.id) + '% remote\n')
    } else console.log(line)
  }
  const { code, signal } = await finished
  if (code !== 0) throw new Error(`Swift smoke failed (${signal ?? code})`)
} finally {
  await server?.stop()
  fs.rmSync(dir, { recursive: true, force: true })
}
