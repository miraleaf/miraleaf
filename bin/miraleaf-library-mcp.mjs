#!/usr/bin/env node
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Miraleaf, MiraleafError, serveMcp } from '../sdk/miraleaf.mjs'
import { createPdfStore } from '../desktop/library.mjs'
import { findZotero, readZoteroLibrary } from '../desktop/zotero-local.mjs'
import { createZoteroReader, parseZoteroName } from '../desktop/zotero.mjs'
import { createWebdavLimiter } from '../desktop/webdav-limit.mjs'
import { zoteroMigrationTools } from '../desktop/zotero-migration-mcp.mjs'
import { fromPage, normalizeArxiv, paperIdsInText, snapshotPaper } from '../shared/capture.js'

const { MIRALEAF_ZOTERO_DIR, MIRALEAF_ZOTERO_BASE_PATH, MIRALEAF_ZOTERO_WEBDAV_URL,
  MIRALEAF_ZOTERO_WEBDAV_USER, MIRALEAF_ZOTERO_WEBDAV_PASSWORD } = process.env
const sources = [MIRALEAF_ZOTERO_DIR && 'local', MIRALEAF_ZOTERO_WEBDAV_URL && 'webdav'].filter(Boolean)
const keyPattern = /^[A-Z0-9]{8}$/

function webdavConfig() {
  const url = new URL(MIRALEAF_ZOTERO_WEBDAV_URL)
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new MiraleafError('Set MIRALEAF_ZOTERO_WEBDAV_URL to the Zotero folder URL and use separate WebDAV credential variables.')
  }
  return { url: url.href.replace(/\/+$/, ''), username: MIRALEAF_ZOTERO_WEBDAV_USER, password: MIRALEAF_ZOTERO_WEBDAV_PASSWORD }
}

async function importRecord(library, collectionId, item) {
  const { items: [saved] } = await library.call('library_import_records', { collection_id: collectionId, records: [item] })
  return saved
}

async function savePdfRecord(local, collectionId, hash, name, fallback) {
  const firstPage = (await local.firstPage(hash).catch(() => '')).slice(0, 20000)
  const ids = paperIdsInText(firstPage)
  if (normalizeArxiv(fallback.title) || ids.arxiv || ids.doi) {
    // 只发送用于识别论文的首页。标识符和标题匹配沿用 library_add 的规则。
    return local.library.add({ collectionId, fileName: name.slice(0, 300), firstPage, tags: fallback.tags })
  }
  return importRecord(local.library, collectionId, fallback)
}

async function saveSnapshot(library, collectionId, html) {
  const page = snapshotPaper(html)
  if (page.arxiv || page.doi) {
    try {
      return await library.add({ collectionId, ...(page.arxiv ? { arxiv: page.arxiv } : { doi: page.doi }) })
    } catch (error) {
      if (![400, 404, 502, 503].includes(error.status)) throw error
    }
  }
  const draft = page.url && page.metas.citation_title ? fromPage({ url: page.url, metas: page.metas }) : null
  if (draft?.title && draft.kind === 'paper') return importRecord(library, collectionId, draft)
  if (page.arxiv && page.title) {
    return importRecord(library, collectionId, { kind: 'paper', title: page.title.slice(0, 500), url: `https://arxiv.org/abs/${page.arxiv}`, ids: { arxiv: page.arxiv } })
  }
  return null
}

function zoteroTool(local) {
  const store = createPdfStore({ root: () => local.dir })
  const limiter = createWebdavLimiter({ file: path.join(local.dir, 'webdav-mcp-limits.json') })
  let running = false
  return {
    name: 'library_import_zotero',
    title: 'Import Zotero into the library',
    annotations: { readOnlyHint: false, destructiveHint: true },
    description: 'Read from the configured Zotero data directory or WebDAV folder. Save metadata in a writable Miraleaf collection and keep PDFs on this computer. Preview the pending count and size with preview. Repeat bounded batches until remaining is zero. Use next_after to continue past failed entries, then start again without after to retry them.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['source'], properties: {
      source: { type: 'string', enum: sources, description: 'Configured Zotero source.' },
      collection_id: { type: 'string', description: 'Writable collection ID from library_collections. Omit for the personal library.' },
      preview: { type: 'boolean', description: 'List counts and estimated size before importing.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum entries to attempt in this batch. Defaults to 20.' },
      after: { type: 'string', pattern: keyPattern.source, description: 'Pass next_after from the previous batch to advance past failures.' },
    } },
    async run(_, { source, collection_id, preview = false, limit = 20, after, ...extra }) {
      if (!sources.includes(source) || typeof preview !== 'boolean' || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
          (collection_id !== undefined && typeof collection_id !== 'string') || (after !== undefined && (typeof after !== 'string' || !keyPattern.test(after))) ||
          Object.keys(extra).length) throw new MiraleafError('Invalid Zotero import arguments. Check the tool schema.')
      if (running) throw new MiraleafError('A Zotero import is running. Wait for the current batch to finish.')
      running = true
      try {
        const { library, server } = local
        const collections = await library.collections()
        const target = collection_id === undefined ? collections.find(entry => entry.personal) : collections.find(entry => entry.id === collection_id)
        if (!target || target.role === 'viewer') throw new MiraleafError('Choose a writable collection from library_collections.')

        const signal = AbortSignal.timeout(36_000)
        let sourceId, entries, reader
        if (source === 'local') {
          const found = MIRALEAF_ZOTERO_DIR === 'auto' ? await findZotero() : { dataDir: MIRALEAF_ZOTERO_DIR }
          if (!found) throw new MiraleafError('Zotero data directory not found. Set MIRALEAF_ZOTERO_DIR to the folder containing zotero.sqlite.')
          const dataDir = await fs.realpath(found.dataDir)
          sourceId = dataDir
          entries = await readZoteroLibrary({ dataDir, basePath: MIRALEAF_ZOTERO_BASE_PATH ?? found.basePath })
        } else {
          const config = webdavConfig()
          sourceId = JSON.stringify([config.url, config.username])
          reader = createZoteroReader({ fetch: limiter.wrap(globalThis.fetch), config, signal })
          entries = await reader.list()
        }

        // 进度按来源、服务器和文献集保存；另一文献集仍可独立导入。
        const checkpoint = JSON.stringify(['zotero', source, sourceId, server, target.id])
        const record = await store.importRecord(checkpoint)
        const signature = entry => JSON.stringify([entry.modified, entry.size, entry.pdfModified, entry.missing])
        const pending = entries.filter(entry => {
          const saved = record[entry.key]
          return !saved || saved.signature !== signature(entry) || Boolean(saved.hash && !existsSync(store.pdfPath(saved.hash)))
        }).sort((a, b) => a.key.localeCompare(b.key, 'en'))
        const queue = after ? pending.filter(entry => entry.key.localeCompare(after, 'en') > 0) : pending
        const summary = {
          source, collectionId: target.id, total: entries.length, pending: pending.length,
          missingPdfs: entries.filter(entry => entry.missing).length,
          pendingBytes: pending.reduce((sum, entry) => sum + entry.size, 0),
        }
        if (preview) return summary

        const imported = []
        const failed = []
        let skipped = 0
        let attempted = 0
        let completed = 0
        let blocked
        try {
          for (const entry of queue.slice(0, limit)) {
            if (signal.aborted) break
            try {
              let hash, saved
              if (reader) {
                const attachment = await reader.read(entry.key)
                if (attachment?.snapshot) {
                  saved = await saveSnapshot(library, target.id, attachment.snapshot)
                } else if (attachment?.bytes) {
                  ;({ hash } = await store.put(attachment.bytes))
                  const { title, authors, date } = parseZoteroName(attachment.name)
                  saved = await savePdfRecord(local, target.id, hash, path.basename(attachment.name), { kind: 'paper', title: title.slice(0, 500), authors, date })
                }
              } else {
                if (entry.pdf) ({ hash } = await store.putFile(entry.pdf))
                saved = entry.loose
                  ? await savePdfRecord(local, target.id, hash, path.basename(entry.pdf), entry.item)
                  : await importRecord(library, target.id, entry.item)
              }
              if (saved) {
                if (saved.previousKey) await store.rekey(server, saved.previousKey, saved.item.key)
                if (hash) await store.attach(server, saved.item.key, hash, `zotero:${entry.key}`, { push: false })
                imported.push({ sourceKey: entry.key, id: saved.item.id, created: saved.created, pdf: Boolean(hash) })
              } else skipped += 1
              record[entry.key] = { signature: signature(entry), hash }
              completed += 1
            } catch (error) {
              if (signal.aborted) break
              if (error.busy || [401, 402, 403, 429].includes(error.status)) {
                blocked = error.message
                break
              }
              failed.push({ sourceKey: entry.key, error: error.message })
            }
            attempted += 1
          }
        } finally {
          if (completed) await store.saveImportRecord(checkpoint, record)
        }
        return {
          ...summary, imported, skipped, failed, remaining: queue.length - attempted,
          ...(attempted ? { next_after: queue[attempted - 1].key } : {}),
          ...(blocked ? { blocked } : {}),
        }
      } finally { running = false }
    },
  }
}

try {
  const client = new Miraleaf()
  const local = client.library.local
  const migration = zoteroMigrationTools(local, { webdav: MIRALEAF_ZOTERO_WEBDAV_URL ? webdavConfig() : undefined })
  await serveMcp(client, client.defaultProject, { localTools: sources.length ? [zoteroTool(local), ...migration] : [] })
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
