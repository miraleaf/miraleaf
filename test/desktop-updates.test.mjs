import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createDesktopUpdates, rememberWorkspace, resumeWorkspace } from '../desktop/updates.mjs'
import { releaseNotes } from '../desktop/scripts/release-notes.mjs'
import { desktopNotes } from '../shared/desktop-notes.js'

test('the current desktop release has bilingual advice and changes for both update channels', () => {
  const { version } = JSON.parse(readFileSync(new URL('../desktop/package.json', import.meta.url)))
  const notes = releaseNotes(version)
  assert.equal(notes?.version, version)
  for (const lang of ['en', 'zh']) {
    assert.ok(notes[lang]?.advice)
    assert.ok(notes[lang].items.length)
  }
  assert.deepEqual(desktopNotes(JSON.stringify(notes), version), notes)
  assert.deepEqual(desktopNotes(notes, version), notes)
})

test('desktop changelog entries match an exact version and stop at the next product', () => {
  const log = [
    '## Desktop v1.2.30 · 2026-08-01', '- Later',
    '## Community edition v1.2.3 · 2026-07-01', '- Server only',
    '## Desktop v1.2.3 · 2026-07-01', 'For readers.', '- Fixed **page**', '  selection.', '### 中文',
    '建议读者升级。', '- 修复了[选页](https://example.org/)。', '### Downloads', 'Packaging information',
    '## Desktop v1.2.2 · 2026-06-01', '- Older',
  ].join('\r\n')
  assert.deepEqual(releaseNotes('1.2.3', log), {
    version: '1.2.3', en: { advice: 'For readers.', items: ['Fixed page selection.'] },
    zh: { advice: '建议读者升级。', items: ['修复了选页。'] },
  })
  assert.equal(releaseNotes('1.2.1', log), null)
})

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

test('only bounded notes for the downloaded version reach windows, including after a failed restart', () => {
  const { updater, updates, changes } = setup()
  const notes = { version: '2.7.0', zh: { advice: '建议升级。', items: ['修复预览。'] } }
  updater.emit('update-downloaded', { version: notes.version, downloadedFile: '/private/file',
    releaseNotes: JSON.stringify({ ...notes, url: 'https://example.org/' }) })
  assert.deepEqual(changes.at(-1), { phase: 'ready', version: notes.version, releaseNotes: notes })
  updates.restart()
  updater.emit('error', new Error('not installed'))
  assert.deepEqual(updates.status(), { phase: 'failed', version: notes.version, releaseNotes: notes })
  for (const releaseNotes of [JSON.stringify(notes), '{oops', '', undefined,
    { version: '2.7.1', en: { items: ['a'.repeat(501)] } }, { version: '2.7.1', zh: { items: [{}] } }]) {
    updater.emit('update-downloaded', { version: '2.7.1', releaseNotes })
    assert.deepEqual(updates.status(), { phase: 'ready', version: '2.7.1' })
  }
})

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
