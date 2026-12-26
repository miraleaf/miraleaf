import { Worker } from 'node:worker_threads'
import { z } from 'zod'
import { archiveFiles } from '../archive.mjs'
import { contentHash, HttpError, lru, requireValue } from '../model.mjs'

const types = { zip: 'application/zip', pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
const cache = new WeakMap()

// Keep expensive conversion off the collaboration event loop. The caller can inspect all conversion losses.
function word(files, main) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./export-word-worker.mjs', import.meta.url), {
      workerData: { files, main }, resourceLimits: { maxOldGenerationSizeMb: 256 },
    })
    const timer = setTimeout(() => worker.terminate(), 30000)
    worker.once('message', ({ bytes, report }) => resolve({ bytes: Buffer.from(bytes), report }))
    worker.once('error', () => reject(new HttpError(422, 'Word conversion failed. Inspect the manuscript or export the source ZIP.')))
    worker.once('exit', () => {
      clearTimeout(timer)
      reject(new HttpError(422, 'Word conversion did not finish. Export the source ZIP.'))
    })
  })
}

async function snapshot({ projectId, services }, manifest, format) {
  const { builds, projects } = services
  if (format === 'pdf') {
    requireValue(manifest.sharePdf, 'PDF sharing is off. Use the desktop copy.', 409)
    requireValue(manifest.pdfCurrent, 'No current shared PDF. Compile and wait for the desktop upload.', 409)
    const pdf = builds.pdfBytes(projectId)
    return { bytes: pdf.data, sha256: pdf.hash }
  }
  // 每次分片请求都经过成员权限和当前版本检查。缓存只用于避免重复压缩。
  if (!cache.has(services)) cache.set(services, lru(80 * 1024 * 1024, entry => entry.bytes.length))
  const key = [projectId, manifest.fingerprint, format].join('/')
  const saved = cache.get(services).get(key)
  if (saved) return saved
  const files = projects.snapshotFiles(projectId)
  const result = format === 'zip'
    ? { bytes: await archiveFiles(files, { mtime: new Date(2000, 0, 1) }) }
    : await word(files, manifest.main)
  requireValue(builds.fingerprint(projectId) === manifest.fingerprint, 'Project changed during export. Start again.', 409)
  result.sha256 = contentHash(result.bytes)
  cache.get(services).set(key, result)
  return result
}

export async function exportProjectChunk(ctx, { format, offset, sha256, chunk_size }) {
  requireValue(!offset || sha256, 'Pass sha256 from the first chunk to continue.')
  const manifest = ctx.services.builds.manifest(ctx.projectId)
  const file = await snapshot(ctx, manifest, format)
  requireValue(!sha256 || sha256 === file.sha256, 'Export changed. Restart at offset zero.', 409)
  const size = file.bytes.length
  requireValue(offset < size, 'Offset outside export.')
  const end = Math.min(size, offset + chunk_size)
  const filename = 'miraleaf-' + ctx.projectId + '.' + format
  const uri = 'miraleaf://exports/' + file.sha256 + '/' + filename
  return {
    filename, size, sha256: file.sha256, fingerprint: manifest.fingerprint, mimeType: types[format],
    offset, next_offset: end < size ? end : null, report: offset ? undefined : file.report,
    resource: { uri: offset || end < size ? uri + '?offset=' + offset + '&end=' + end : uri,
      mimeType: offset || end < size ? 'application/octet-stream' : types[format],
      blob: file.bytes.subarray(offset, end).toString('base64') },
  }
}

export const exportTools = [
  {
    name: 'build_status', title: 'Check desktop build and shared PDF', effect: 'read', outside: true, role: 'viewer',
    description: 'Inspect your latest desktop build and whether the shared PDF matches the live project. The last build may predate edits.',
    input: z.strictObject({}),
    run({ services: { builds }, projectId, user }) {
      const { main, engine, fingerprint, sharePdf, pdfCurrent } = builds.manifest(projectId)
      return { main, engine, fingerprint, sharePdf, pdfCurrent, desktopOnline: builds.desktopOnline(projectId, user.id),
        lastBuild: builds.latest(projectId, user.id), pdf: sharePdf ? builds.sharedPdf(projectId, fingerprint) : null }
    },
  },
  {
    name: 'export_project', title: 'Export accepted project files, Word or PDF', effect: 'read', outside: true, role: 'editor',
    description: 'Get a source ZIP, Word document with a conversion report, or the current shared PDF. Pending proposals are excluded. Decode each embedded resource blob separately. Follow next_offset with the same sha256 until null, concatenate bytes and verify the hash.',
    input: z.strictObject({
      format: z.enum(['zip','docx','pdf']).describe('Source ZIP, editable Word with supported bitmap images, or latest matching shared PDF.'),
      offset: z.int().nonnegative().default(0).describe('Byte offset returned as next_offset. Start at zero.'),
      sha256: z.string().regex(/^[a-f0-9]{64}$/).optional().describe('Expected SHA-256 of the entire file. Required to continue a download.'),
      chunk_size: z.int().min(1024).max(1024 * 1024).default(512 * 1024).describe('Maximum bytes to return before base64 encoding.'),
    }),
    run: exportProjectChunk,
  },
]
