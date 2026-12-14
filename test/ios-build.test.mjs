import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

// Exercise the shell wrapper on Linux as well as macOS. The real compiler
// and simulator have their own native checks.
test('iOS build propagates failures and checks the simulator app resources', { skip: process.platform === 'win32' }, t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf ios '))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  fs.copyFileSync(new URL('../ios/build.sh', import.meta.url), path.join(cwd, 'build.sh'))
  fs.writeFileSync(path.join(cwd, 'build-core.mjs'), 'process.exit(Number(process.env.CORE_STATUS))')
  fs.writeFileSync(path.join(cwd, 'xcodebuild'), `#!/bin/sh
echo 'fixture build output'
exit "$XCODE_STATUS"
`, { mode: 0o755 })
  const run = (xcode, core = 0) => spawnSync('/bin/sh', ['build.sh'], {
    cwd, encoding: 'utf8', env: { ...process.env, PATH: cwd + ':' + process.env.PATH, XCODE_STATUS: String(xcode), CORE_STATUS: String(core) },
  })
  assert.equal(run(0, 17).status, 17)
  const failed = run(65)
  assert.equal(failed.status, 65)
  assert.match(failed.stderr, /fixture build output/)
  const app = path.join(cwd, 'build/Build/Products/Debug-iphonesimulator/Miraleaf.app')
  fs.mkdirSync(app, { recursive: true })
  for (const name of ['Miraleaf', 'Info.plist', 'prelude.js']) fs.writeFileSync(path.join(app, name), 'fixture')
  const missing = run(0)
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /core\.js/)
  fs.writeFileSync(path.join(app, 'core.js'), 'fixture')
  assert.equal(run(0).status, 0)
  assert.equal(run(74).status, 74, 'a previous product must not mask a failed build')
})
