import { api, get, post } from './api.js'

/**
 * LaTeX runs on the user's computer, inside the Miraleaf desktop app
 * (desktop/). In a plain browser `bridge` is undefined: the UI still edits
 * and collaborates, and points to the desktop app for PDFs.
 */
// superleafDesktop: what desktop apps from before the rename to Miraleaf call it.
export const bridge = typeof window !== 'undefined' ? window.miraleafDesktop ?? window.superleafDesktop : undefined
export const hasDesktop = Boolean(bridge)

const syncing = new Map()

/**
 * Bring the local build directory up to date: fetch the server's content
 * manifest, download only the files whose hash changed, hand them to the
 * desktop app. Concurrent callers share one sync.
 */
export function syncProject(projectId) {
  if (syncing.has(projectId)) return syncing.get(projectId)
  const job = (async () => {
    const manifest = await get(`/api/projects/${projectId}/manifest`)
    const stale = new Set(await bridge.stale(projectId, manifest))
    const contents = {}
    await Promise.all(manifest.files.filter(file => stale.has(file.path)).map(async file => {
      const response = await api('GET', `/api/projects/${projectId}/files/${file.id}/raw`, undefined, { raw: true })
      contents[file.path] = new Uint8Array(await response.arrayBuffer())
    }))
    await bridge.apply(projectId, manifest, contents)
    return manifest
  })().finally(() => syncing.delete(projectId))
  syncing.set(projectId, job)
  return job
}

const MAX_SHARED_PDF = 32 * 1024 * 1024

/** Hand the PDF this computer just built to the project, so members without a local build see it too. */
async function sharePdf(projectId, manifest, result) {
  // The desktop app hands over a compressed copy when it has Ghostscript; older builds only expose the file itself.
  const shared = bridge.sharedPdf ? await bridge.sharedPdf(projectId) : null
  const bytes = shared?.bytes ?? new Uint8Array(await (await fetch(result.pdfUrl)).arrayBuffer())
  if (!bytes.byteLength || bytes.byteLength > MAX_SHARED_PDF) return
  const query = `fingerprint=${manifest.fingerprint}${Number.isInteger(result.pages) ? `&pages=${result.pages}` : ''}${shared?.compressed ? `&original=${shared.originalBytes}` : ''}`
  await api('PUT', `/api/projects/${projectId}/pdf?${query}`, bytes, { headers: { 'content-type': 'application/pdf' } })
}

/**
 * Sync, compile locally, report the summary to the server. Returns the build summary plus `pdfUrl`.
 * With `share`, the PDF is uploaded in the background unless the project already has one of this exact source.
 */
export async function compileProject(projectId, { requestId, share = false } = {}) {
  const manifest = await syncProject(projectId)
  const result = await bridge.compile(projectId, { engine: manifest.engine, main: manifest.main, name: await luaName(projectId, manifest.engine) })
  const summary = await post(`/api/projects/${projectId}/builds`, {
    status: result.status, durationMs: result.durationMs, pages: result.pages ?? null,
    issues: result.issues.slice(0, 500).map(issue => ({ level: issue.level, file: issue.file ?? null, line: issue.line ?? null, message: String(issue.message).slice(0, 4000) })),
    log: result.log.slice(-400_000), ...(requestId ? { requestId } : {}),
  })
  if (share && manifest.sharePdf && !manifest.pdfCurrent && result.pdfUrl && result.status !== 'failure') {
    sharePdf(projectId, manifest, result).catch(error => console.warn('[pdf] not shared:', error.message))
  }
  return { ...summary, pdfUrl: result.pdfUrl, noTex: result.noTex }
}

/** LuaLaTeX runs only for a project trusted on this computer; the desktop app's question names the project. */
const luaName = async (projectId, engine) => (/lua/i.test(engine ?? '') ? (await get(`/api/projects/${projectId}`).catch(() => null))?.name : undefined)

const recent = new Map()

let serverRenders = null
/** Whether this server renders single fragments for browsers without the desktop app (asked once). */
export function serverSnippets() {
  serverRenders ??= get('/api/config').then(config => Boolean(config.snippets)).catch(() => false)
  return serverRenders
}

/**
 * Render one fragment for the Visual view as a cropped PDF: `{ ok, id, url }`.
 * In the desktop app TeX runs locally (one sync per render pass, not per
 * fragment). In a plain browser the server renders it, if it offers that;
 * otherwise this rejects with `noTex` set.
 */
export async function snippet(projectId, options) {
  if (!bridge) {
    if (!await serverSnippets()) throw Object.assign(new Error('No TeX: neither the desktop app nor this server can render fragments'), { noTex: true })
    const result = await post(`/api/projects/${projectId}/snippets`, options)
    return { ...result, url: result.ok ? `/api/projects/${projectId}/snippets/${result.id}.pdf` : null }
  }
  const last = recent.get(projectId)
  if (!last || Date.now() - last.time > 5000) recent.set(projectId, { time: Date.now(), job: syncProject(projectId).catch(error => { recent.delete(projectId); throw error }) })
  await recent.get(projectId).job
  return bridge.snippet(projectId, options)
}

/**
 * How TeX lays the project out — its preamble compiled around an empty skeleton (shared/layout-profile.js):
 * `{ ok, preamble, profile }`. The desktop app measures with the local TeX, a plain browser asks the server if it
 * renders fragments; with neither this resolves to null. A desktop app from before this call exists also gives null.
 */
export async function layoutProfile(projectId) {
  if (!bridge) return await serverSnippets() ? post(`/api/projects/${projectId}/layout`, {}) : null
  if (!bridge.layout) return null
  const last = recent.get(projectId)
  if (!last || Date.now() - last.time > 5000) recent.set(projectId, { time: Date.now(), job: syncProject(projectId).catch(error => { recent.delete(projectId); throw error }) })
  await recent.get(projectId).job
  return bridge.layout(projectId)
}

/** Bring a saved version into a local build directory of its own: the old side of a comparison. */
async function syncVersion(projectId, versionId) {
  const manifest = await get(`/api/projects/${projectId}/versions/${versionId}/manifest`)
  const stale = new Set(await bridge.versionStale(projectId, versionId, manifest))
  const contents = {}
  await Promise.all(manifest.files.filter(file => stale.has(file.path)).map(async file => {
    const response = await api('GET', `/api/projects/${projectId}/versions/${versionId}/file?path=${encodeURIComponent(file.path)}`, undefined, { raw: true })
    contents[file.path] = new Uint8Array(await response.arrayBuffer())
  }))
  await bridge.versionApply(projectId, versionId, manifest, contents)
  return manifest
}

/**
 * An item whose identity changed on the server (its title was edited and it has no DOI, arXiv id or link; a DOI was
 * learned) takes the PDF kept on this computer along: the PDF is filed under the identity. `result` is what a save or an
 * update answered (`{ item, previousKey }`, or the item with `previousKey`); it is returned as given.
 */
export async function followIdentity(result) {
  const item = result?.item ?? result
  const previous = result?.previousKey ?? item?.previousKey
  if (previous && item?.key && previous !== item.key && bridge?.library?.rekey) await bridge.library.rekey(previous, item.key).catch(() => {})
  return result
}

/** Hear what a compile or a marked build is waiting for while TinyTeX fetches packages (`{ projectId, what, stage, packages, name, index, total }`); returns the way to stop listening. */
export function onTexProgress(listener) {
  return bridge?.onTexProgress?.(listener) ?? (() => {})
}

/** Whether this desktop app can build a marked-up manuscript (older builds cannot). */
export const canMark = Boolean(bridge?.marked)

/**
 * The marked-up manuscript a journal asks for with a revision: what changed
 * from the saved version `from` to the version `to` (or to the paper as it
 * is now), compiled locally. Returns the desktop app's report and, when a
 * PDF came out, its `bytes`.
 */
export async function markedManuscript(projectId, { from, to = null }) {
  const [old, current] = await Promise.all([syncVersion(projectId, from), to ? syncVersion(projectId, to) : syncProject(projectId)])
  const result = await bridge.marked(projectId, { from, to, engine: current.engine, main: current.main, oldMain: old.main, name: await luaName(projectId, current.engine) })
  const bytes = result.status === 'failure' ? null : await bridge.markedPdf(projectId, to)
  return { ...result, bytes }
}
