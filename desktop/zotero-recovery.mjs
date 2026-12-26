import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { readCapped } from './library.mjs'
import { createZoteroReader, unzip } from './zotero.mjs'
import { createWebdavLimiter } from './webdav-limit.mjs'
import { safeZoteroPath, walkZoteroFiles } from './zotero-source.mjs'

const maxAttachment = 250 * 1024 * 1024
const pdf = bytes => bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))
const officialDownload = /^(?:api\.)?zotero\.org$|^zoterofilestorage\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/i

function cloudName(header) {
  const extended = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  if (extended) {
    try { return decodeURIComponent(extended) } catch { /* use the regular filename */ }
  }
  return header?.match(/filename="([^"]+)"/i)?.[1] ?? header?.match(/filename=([^;]+)/i)?.[1]
}

/** Read only. The Zotero API key is never forwarded to the signed storage URL. */
async function zoteroFiles(attachment, env, signal, fetch) {
  const group = attachment.library?.type === 'group'
  const owner = group ? attachment.library.groupId : env.MIRALEAF_ZOTERO_USER_ID
  if (!/^\d+$/.test(String(owner ?? ''))) throw new Error('Zotero storage requires the source group or user ID.')
  const resource = `https://api.zotero.org/${group ? 'groups' : 'users'}/${owner}/items/${attachment.storageKey}/file`
  let response = await fetch(resource, { headers: { 'Zotero-API-Key': env.MIRALEAF_ZOTERO_API_KEY, 'Zotero-API-Version': '3' }, redirect: 'manual', signal })
  let header = response.headers.get('content-disposition')
  for (let hop = 0; response.status >= 300 && response.status < 400; hop += 1) {
    const remote = new URL(response.headers.get('location') ?? '', 'https://api.zotero.org')
    if (hop >= 3 || !/^https:$/.test(remote.protocol) || remote.username || remote.password ||
        (remote.port && remote.port !== '443') || !officialDownload.test(remote.hostname)) throw new Error('Unexpected Zotero storage redirect.')
    response = await fetch(remote, { redirect: 'manual', signal })
    header ??= response.headers.get('content-disposition')
  }
  if (!response.ok) throw new Error(`Zotero Storage HTTP ${response.status}`)
  const bytes = await readCapped(response, maxAttachment, 'Zotero attachment exceeds 250 MB.')
  if (bytes.subarray(0, 4).equals(Buffer.from([0x50,0x4b,0x03,0x04]))) return unzip(bytes)
  const name = attachment.mainHint ?? cloudName(header)
  if (!name) throw new Error('Zotero Storage returned a file without an original filename.')
  return [{ name, bytes }]
}

export function zoteroRecovery({ env = process.env, root, config, fetch = globalThis.fetch }) {
  const limiter = createWebdavLimiter({ file: path.join(root, 'webdav-recovery-limits.json') })
  return async function recover(attachment, signal) {
    const key = attachment.key
    const fromDisk = env.MIRALEAF_ZOTERO_RECOVERY_DIR &&
      path.join(env.MIRALEAF_ZOTERO_RECOVERY_DIR, key)
    const supplied = fromDisk && (await fs.lstat(fromDisk).catch(() => null))?.isDirectory()
    const files = supplied ? await walkZoteroFiles(fromDisk) : null
    let provider, entries
    if (files?.length) {
      provider = 'directory'
      entries = files.map(file => ({ name: file.relative, localFile: file.file }))
    } else if (!attachment.linked && attachment.library?.type !== 'group' && config.webdav) {
      provider = 'webdav'
      entries = await createZoteroReader({ fetch: limiter.wrap(fetch), config: config.webdav, signal }).readFiles(attachment.storageKey)
    } else if (!attachment.linked && env.MIRALEAF_ZOTERO_API_KEY) {
      provider = 'zotero'
      entries = await zoteroFiles(attachment, env, signal, fetch)
    } else throw new Error('No read-only recovery source is configured for this attachment.')
    entries = entries.filter(entry => !entry.name.split('/').some(name => name === '__MACOSX' || name === '.DS_Store'))
      .map(entry => ({ ...entry, name: safeZoteroPath(entry.name) }))
    const matching = entries.filter(entry => attachment.mainHint ? entry.name === attachment.mainHint ||
      (!attachment.mainHint.includes('/') && path.basename(entry.name) === attachment.mainHint) :
      attachment.contentType === 'application/pdf' ? /\.pdf$/i.test(entry.name) : attachment.contentType === 'text/html' ? /\.html?$/i.test(entry.name) : entries.length === 1)
    if (matching.length !== 1 || new Set(entries.map(entry => entry.name)).size !== entries.length) throw new Error('The original attachment filename cannot be verified in the recovery source.')
    const main = matching[0]
    const staging = path.join(root, 'recovered', `.${key}-${randomUUID()}`)
    const destination = path.join(root, 'recovered', key)
    await fs.mkdir(staging, { recursive: true, mode: 0o700 })
    try {
      for (const entry of entries) {
        const target = path.join(staging, 'files', entry.name)
        await fs.mkdir(path.dirname(target), { recursive: true })
        if (entry.localFile) await fs.copyFile(entry.localFile, target)
        else await fs.writeFile(target, entry.bytes, { mode: 0o600 })
      }
      const mainPath = path.join(staging, 'files', main.name)
      const { size } = await fs.stat(mainPath)
      if (!size || size > maxAttachment) throw new Error('Invalid Zotero attachment size.')
      if (attachment.contentType === 'application/pdf' || /^[a-f0-9]{32}$/i.test(attachment.storageHash ?? '')) {
        const bytes = await fs.readFile(mainPath)
        if (attachment.contentType === 'application/pdf' && !pdf(bytes)) throw new Error('The recovery source did not return a PDF.')
        if (/^[a-f0-9]{32}$/i.test(attachment.storageHash ?? '') &&
            createHash('md5').update(bytes).digest('hex') !== attachment.storageHash.toLowerCase()) {
          throw new Error('The source file checksum does not match the Zotero database.')
        }
      }
      await fs.writeFile(path.join(staging, 'receipt.json'), JSON.stringify({ main: main.name, provider }), { mode: 0o600 })
      await fs.rename(staging, destination)
      return { key, provider, files: entries.length }
    } finally { await fs.rm(staging, { recursive: true, force: true }) }
  }
}
