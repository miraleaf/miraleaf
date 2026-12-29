// 这组普通 JSON API 可作为一个独立进程发布。只接收请求正文和查询参数。
// invoke 只能执行本次请求已授权的那一个操作，不能选择用户、路由、数据库或文件。
import { z } from 'zod'
import { parse, requireValue, title, uuid } from '../model.mjs'
import { fromText } from '../../shared/capture.js'
import { RESEARCH_TYPES } from '../../shared/extraction.js'
import { inboxPageSize, inboxSearchLimit, inboxSorts, inboxViews } from '../../shared/subscription-inbox.js'

const identifier = z.object({
  arxiv:z.string().max(80).optional(), doi:z.string().max(300).optional(), pmid:z.string().max(120).optional(),
  pmcid:z.string().max(120).optional(), isbn:z.string().max(40).optional(),
})
const collection = z.object({ name:z.string().trim().min(1).max(120) })
const researchType = z.enum(RESEARCH_TYPES).optional()
const concept = z.object({ name:z.string().trim().min(1).max(120), type:z.string().max(20).optional(), relation:z.string().max(20).optional(), family:z.string().max(120).optional() })
const edge = z.object({ kind:z.string().max(20), to:uuid })
const quote = z.object({ page:z.number().int().nullable().optional(), quote:z.string().max(600), verified:z.boolean().optional(), match:z.enum(['exact','close']).nullable().optional() })
const facet = z.object({ key:z.string().max(40), summary:z.string().max(2000).default(''), stated:z.boolean().optional(), evidence:z.array(quote).max(4).default([]), concepts:z.array(concept).max(6).default([]) })

const read = () => undefined
const raw = req => req.body
const body = schema => req => parse(schema, req.body)
const ok = () => ({ok:true})
function capture(req) {
  const {collectionId, item, text} = parse(z.object({
    collectionId:uuid.optional(), item:z.record(z.string(),z.unknown()).optional(), text:z.string().max(4000).optional(),
  }), req.body)
  if (item) return {collectionId,item}
  const draft = fromText(text ?? '')
  requireValue(draft, 'item or text is required')
  const { resolve, ...rest } = draft
  return { collectionId, item:rest, resolve:resolve ? {[resolve]:rest.ids[resolve]} : undefined, link:true }
}

// 参数整理、校验和响应组装全部在 API 进程完成。嵌入模式复用同一份实现。
function endpoint(input, status=200, render=value=>value) {
  return async (req, invoke) => {
    const result = await invoke(input(req))
    return {status:typeof status === 'function' ? status(result) : status, data:render(result)}
  }
}
const get = endpoint(read)
const send = endpoint(raw)
const remove = endpoint(read,200,ok)
const saved = input => endpoint(input, result=>result.created ? 201 : 200)
export const handlers = {
  projects:get, templates:get, createProject:endpoint(body(z.object({name:title,template:z.string().default('blank')})),201),
  account:get, preferences:endpoint(body(z.object({uiLanguage:z.enum(['en','zh']).optional(),agentLanguage:z.enum(['en','zh']).optional()}))),
  library:endpoint(read,200,({collections,personal,invitations,extractions,remaining})=>({
    collections,personal,invitations,features:{extractions},aiRemaining:Number.isFinite(remaining) ? remaining : null,
  })),
  questions:get, askCollection:endpoint(raw,201), cancelQuestion:get,
  createCollection:endpoint(body(collection),201), renameCollection:endpoint(body(collection),200,ok), deleteCollection:remove,
  members:get, removeMember:remove, accept:get, decline:remove,
  items:endpoint(({query})=>({q:String(query.q ?? '').slice(0,200),kind:String(query.kind ?? '')})),
  save:saved(raw), capture:saved(capture), resolve:endpoint(body(identifier)),
  item:get, zotero:get, updateItem:send, deleteItem:remove, copy:saved(body(z.object({collectionId:uuid}))),
  links:get, link:endpoint(raw,201), unlink:endpoint(raw,200,ok),
  annotations:get, annotate:endpoint(raw,201), updateAnnotation:send, deleteAnnotation:remove,
  chat:get, ask:send, extract:endpoint(body(z.object({context:z.string().max(200000).optional(),researchType}))),
  applyExtraction:endpoint(body(z.object({researchType,facets:z.array(facet).max(12).default([]),
    concepts:z.array(concept).max(30).default([]),links:z.array(edge).max(50).default([])}))),
  references:get, setReferences:endpoint(({body})=>body?.references), relations:get,
  aspects:endpoint(body(z.object({aspects:z.array(z.record(z.string(),z.unknown())).max(12)}))),
  lookup:endpoint(body(z.array(z.string().max(40)).min(1).max(50))),
  batch:endpoint(body(z.array(z.record(z.string(),z.unknown())).min(1).max(500))),
  shareInfo:get, share:endpoint(body(z.strictObject({confirm:z.literal(true),includeQuery:z.boolean().default(false)}))),
  unshare:get, subscriptions:get, subscribe:endpoint(raw,201), adjust:send,
  inbox:endpoint(({query})=>parse(z.object({
    view:z.enum(inboxViews).default('all'),feed:uuid.optional(),after:uuid.optional(),
    q:z.string().trim().max(inboxSearchLimit).optional(),timeZone:z.string().max(80).optional(),sort:z.enum(inboxSorts).default('score'),
  }),query)),
  seen:endpoint(body(z.object({ids:z.array(uuid).min(1).max(inboxPageSize),seen:z.boolean()}))),
  issue:endpoint(({query})=>query.run && parse(uuid,query.run)),
  configure:send, unsubscribe:get, run:endpoint(read,202), figure:get,
  mark:endpoint(body(z.union([z.strictObject({seen:z.boolean()}),z.strictObject({starred:z.boolean()}),z.strictObject({collectionId:uuid})]))),
}
