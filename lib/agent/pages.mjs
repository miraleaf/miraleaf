import { z } from 'zod'
import { HttpError, id, uuid } from '../model.mjs'

const pageNumber = z.number().int().min(1).max(100000)
const windowId = z.string().regex(/^[a-f0-9]{32}$/)
const surface = z.enum(['visual', 'pdf'])

export const pageView = z.strictObject({
  windowId, mode: z.enum(['visual', 'source', 'pdf']), page: pageNumber.optional(),
})

export const requestedPage = (view, input) => input?.page ?? (view?.mode === input?.view ? view?.page : undefined) ?? 1

export const inspectPage = {
  name: 'inspect_page', title: 'Inspect a rendered manuscript page', effect: 'read', role: 'editor', builtinOnly: true,
  description: 'Read one actual Visual or compiled PDF page from the requesting editor. Returns positioned text, page count, provenance and any available image. Empty or partial text cannot prove absence.',
  input: z.strictObject({
    view: surface.describe('visual for the editable page or pdf for the compiled output.'),
    page: pageNumber.optional().describe('Physical page starting at 1. Defaults to the visible page of the requested view, otherwise 1.'),
  }),
  run(ctx, input) {
    if (!ctx.readPage) throw new HttpError(409, 'No connected editor for this turn. Page not inspected.')
    return ctx.readPage(input)
  },
}

// 页面是来自客户端的非可信数据。只允许一页有界的文字和可选 JPEG，不接受文件路径或任意 URL。
export const pageReply = z.strictObject({
  requestId: uuid, windowId,
  result: z.union([
    z.strictObject({ error: z.enum(['unavailable', 'out_of_range', 'read_failed', 'changed']), pages: pageNumber.optional() }),
    z.strictObject({
      page: pageNumber, pages: pageNumber, source: z.enum(['visual', 'visual-preview', 'desktop', 'shared']),
      content: z.string().max(24000), truncated: z.boolean(), pendingEdits: z.boolean(),
      hash: z.string().regex(/^[a-f0-9]{64}$/).optional(), buildId: uuid.optional(),
      image: z.string().max(1400000).regex(/^\/9j\/[a-zA-Z0-9+/]+=*$/).optional(),
    }),
  ]),
})

export function createPageRequests({ bus, builds, images, timeout = 12000 }) {
  const pending = new Map()

  function reader(projectId, userId, view) {
    if (!view) return
    return input => {
      const surface = input.view
      const page = requestedPage(view, input)
      const requestId = id()
      return new Promise(resolve => {
        function finish(result) {
          clearTimeout(timer)
          pending.delete(requestId)
          resolve({ view: surface, page, ...result })
        }
        const timer = setTimeout(() => finish({ error: 'editor_timeout' }), timeout)
        pending.set(requestId, { projectId, userId, windowId: view.windowId, surface, page, finish })
        const sent = bus.requestPage(projectId, userId, view.windowId, { type: 'page.request', requestId, view: surface, page, image: images })
        if (!sent) finish({ error: 'editor_disconnected' })
      })
    }
  }

  function answer(projectId, userId, { windowId, requestId, result }) {
    const task = pending.get(requestId)
    if (!task || task.windowId !== windowId || task.projectId !== projectId || task.userId !== userId) {
      throw new HttpError(404, 'Page request expired or not found')
    }
    if (result.error) return task.finish(result)
    const { source, page, pages, image, hash, buildId, pendingEdits, ...text } = result
    const pdf = source === 'desktop' || source === 'shared'
    if (page !== task.page || page > pages || pdf !== (task.surface === 'pdf') || (image && !images)) {
      throw new HttpError(400, 'Unexpected page response')
    }
    let freshness
    if (pdf) {
      freshness = 'unknown'
      if (source === 'shared') {
        const shared = builds.sharedPdf(projectId)
        if (!shared || hash !== shared.hash) return task.finish({ error: 'changed' })
        freshness = shared.stale ? 'stale' : 'current'
      } else if (buildId) {
        const latest = builds.latest(projectId, userId)
        if (latest?.id === buildId && latest.status === 'success' && latest.fingerprint) {
          freshness = latest.fingerprint === builds.fingerprint(projectId) ? 'current' : 'stale'
        }
      }
      if (pendingEdits && freshness === 'current') freshness = 'unknown'
    }
    task.finish({ source, pages, freshness, pendingEdits, ...text, image, imageAttached: Boolean(image) })
  }

  function close() {
    for (const task of pending.values()) task.finish({ error: 'editor_disconnected' })
  }
  return { reader, answer, close }
}
