import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createDesktopUpdates, rememberWorkspace, resumeWorkspace } from '../desktop/updates.mjs'

test('resume the last project only once, without its query or fragment, only on the expected server and version', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'desktop-update-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'return.json')
  const home = 'https://local.example'
  const project = home + '/project/' + crypto.randomUUID()
  rememberWorkspace(file, project + '?unrelated=private#temporary', '2.8.0')
  assert.doesNotMatch(readFileSync(file, 'utf8'), /private|temporary/)
  assert.equal(resumeWorkspace(file, home, '2.8.0'), project)
  assert.equal(resumeWorkspace(file, home, '2.8.0'), home)
  rememberWorkspace(file, home + '/invite/secret', '2.8.0')
  assert.equal(existsSync(file), false)
  rememberWorkspace(file, project, '2.8.0')
  assert.equal(resumeWorkspace(file, 'https://other.example', '2.8.0'), 'https://other.example')
  rememberWorkspace(file, project, '2.8.0')
  assert.equal(resumeWorkspace(file, home, '2.7.9'), home)
})

function setup() {
  const updater = new EventEmitter()
  const changes = [], installs = []
  updater.quitAndInstall = options => installs.push(options)
  const updates = createDesktopUpdates(updater, state => changes.push(state))
  return { updates, updater, changes, installs }
}

test('silent check and download, a single manual restart only after the download is verified', async () => {
  const { updater, updates, changes, installs } = setup()
  assert.equal(updater.autoInstallEvent, 'manual')
  assert.equal(updater.allowDowngrade, false)
  assert.deepEqual(updater.crossOriginHeaders(), [])
  let checks = 0
  const download = Promise.withResolvers()
  updater.checkForUpdates = async () => {
    checks++
    updater.emit('update-available', { version: '2.8.1' })
    return { downloadPromise: download.promise }
  }
  const checking = updates.check()
  await updates.check()
  updates.restart()
  assert.deepEqual(installs, [])
  assert.deepEqual(changes, [])
  updater.emit('update-downloaded', { version: '2.8.1', downloadedFile: '/local/file' })
  download.resolve()
  await checking
  await updates.check()
  assert.equal(checks, 1)
  assert.deepEqual(updates.status(), { phase: 'ready', version: '2.8.1' })
  updates.restart()
  updates.restart()
  assert.deepEqual(installs, [{ isSilent: true, isForceRunAfter: true }])
  assert.deepEqual(changes.map(s => s.phase), ['ready', 'installing'])
})

test('offline, missing release and rejected download stay quiet and allow the next check', async () => {
  const { updates, updater, changes, installs } = setup()
  updater.checkForUpdates = async () => { throw new Error('offline') }
  await updates.check()
  updater.checkForUpdates = async () => ({ isUpdateAvailable: false })
  await updates.check()
  updater.checkForUpdates = async () => ({ downloadPromise: Promise.reject(new Error('bad checksum')) })
  await updates.check()
  updates.restart()
  assert.deepEqual([changes, installs], [[], []])
  updater.checkForUpdates = async () => updater.emit('update-downloaded', { version: '2.8.2' })
  await updates.check()
  assert.equal(updates.status().phase, 'ready')
})

test('an install failure allows retry and never restarts automatically after revalidation', async () => {
  const { updates, updater, installs } = setup()
  updater.emit('update-downloaded', { version: '2.8.3' })
  updates.restart()
  updater.emit('error', new Error('install failed'))
  assert.equal(updates.status().phase, 'failed')
  const download = Promise.withResolvers()
  updater.checkForUpdates = async () => ({ downloadPromise: download.promise })
  assert.equal(updates.restart().phase, 'retrying')
  updates.restart()
  updater.emit('update-downloaded', { version: '2.8.4' })
  download.resolve()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(updates.status(), { phase: 'ready', version: '2.8.4' })
  assert.equal(installs.length, 1)
  updater.quitAndInstall = () => { throw new Error('installer unavailable') }
  assert.equal(updates.restart().phase, 'failed')
})
