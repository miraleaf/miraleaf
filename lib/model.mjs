import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { z } from 'zod'

export const id = randomUUID
export const now = () => new Date().toISOString()
export const sha = value => createHash('sha256').update(value).digest('hex')
/** Content address of a file: SHA-256 of its bytes (text files: their UTF-8 encoding). */
export const contentHash = bytes => createHash('sha256').update(bytes).digest('hex')

/** A small LRU bounded by a caller-defined weight (entry count by default). */
export function lru(limit, weigh = () => 1) {
  const map = new Map()
  let total = 0
  return {
    get(key) {
      const hit = map.get(key)
      if (!hit) return undefined
      map.delete(key)
      map.set(key, hit)
      return hit.value
    },
    set(key, value) {
      const old = map.get(key)
      if (old) { total -= old.weight; map.delete(key) }
      const weight = weigh(value)
      if (weight > limit) return
      map.set(key, { value, weight })
      total += weight
      for (const [oldest, entry] of map) {
        if (total <= limit) break
        map.delete(oldest)
        total -= entry.weight
      }
    },
  }
}
export const maxText = 1024 * 1024
export const maxProjectBytes = 64 * 1024 * 1024
export const maxFiles = 500
export const maxAsset = 16 * 1024 * 1024
export const maxPdf = 32 * 1024 * 1024

export class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code }
}

export function requireValue(condition, message, status = 400) {
  if (!condition) throw new HttpError(status, message)
}

// 客户端打开编辑器时读到的版本。旧客户端和只改部分字段的脚本仍可省略。
export function requireCurrent(input, row) {
  requireValue(input?.baseUpdated == null || input.baseUpdated === row.updated,
    '内容已在别处修改。请保留你的改动，重新打开后核对再保存。 / Changed elsewhere. Keep your edits and reopen to compare before saving.', 409)
}

export function parse(schema, value) {
  const result = schema.safeParse(value)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw new HttpError(400, `${issue.path.join('.') || 'input'}: ${issue.message}`)
  }
  return result.data
}

export const uuid = z.uuid()
export const title = z.string().trim().min(1).max(160)
export const text = z.string().max(16000)
export const email = z.email().max(254).transform(value => value.toLowerCase())
export const password = z.string().min(8).max(200)
export const role = z.enum(['owner', 'editor', 'viewer'])
export const engine = z.enum(['pdflatex', 'xelatex', 'lualatex'])
export const selection = z.object({
  fileId: uuid,
  start: z.number().int().min(0),
  end: z.number().int().min(1),
  quote: z.string().min(1).max(16000),
})

const textExtensions = new Set(['.tex', '.bib', '.bbl', '.sty', '.cls', '.bst', '.bbx', '.cbx', '.def', '.cfg', '.clo', '.txt', '.md', '.csv', '.json', '.tsv', '.dat', '.yaml', '.yml', '.py', '.r', '.m', '.lua', '.tikz', '.pgf', '.ltx', '.dtx', '.ins', '.gnuplot', '.svg'])
const assetTypes = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.pdf': 'application/pdf', '.eps': 'application/postscript', '.ps': 'application/postscript',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2',
}
export function fileType(name) {
  const extension = path.posix.extname(name).toLowerCase()
  if (textExtensions.has(extension)) return 'text'
  if (Object.hasOwn(assetTypes, extension)) return assetTypes[extension]
  return null
}
export function projectPath(name) {
  requireValue(typeof name === 'string' && name.length <= 240 && !/[\\:\x00-\x1f\x7f]/.test(name) &&
    name.split('/').every(segment => segment && !segment.startsWith('.') && !segment.startsWith('-') &&
      segment === segment.trim() && !/[<>|?*"]/.test(segment)), `无效的项目文件路径 / invalid project path: ${String(name).slice(0, 80)}`)
  return name
}

export function checkFile(name, data) {
  projectPath(name)
  const type = fileType(name)
  requireValue(type, `不支持的文件格式 / unsupported file type: ${name}`)
  requireValue(data.byteLength <= (type === 'text' ? maxText : maxAsset), `文件超过大小上限 / file too large: ${name}`, 413)
  if (type !== 'text') return { path: name, data, type }
  let source
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(data) }
  catch { throw new HttpError(400, `文本文件须使用 UTF-8 编码 / text files must be UTF-8: ${name}`) }
  requireValue(!source.includes('\x00'), '文本文件含有空字符 / text file contains NUL')
  return { path: name, text: source.replace(/\r\n?/g, '\n').replace(/^﻿/, ''), type }
}

export function checkFileTree(files) {
  const names = new Set()
  for (const { path: name } of files) {
    const normalized = name.normalize('NFC').toLowerCase()
    requireValue(!names.has(normalized), `文件名重复 / duplicate file: ${name}`)
    names.add(normalized)
  }
  for (const name of names) {
    const segments = name.split('/')
    segments.pop()
    while (segments.length) {
      requireValue(!names.has(segments.join('/')), '文件名和文件夹名冲突 / a file and a folder share a name')
      segments.pop()
    }
  }
}

/* ------------------------------------------------------------------ */
/* Ontology: claims in the paper ← artifacts ← runs → commits/datasets */
/* ------------------------------------------------------------------ */

export const nodeTypes = ['claim', 'artifact', 'run', 'code', 'commit', 'dataset']
/** edge kind → [allowed source kind, allowed target kind] */
export const edgeTypes = {
  supports: ['artifact', 'claim'],
  produces: ['run', 'artifact'],
  uses_commit: ['run', 'commit'],
  uses_dataset: ['run', 'dataset'],
  implements: ['commit', 'claim'],
  // Added by the local-project scan: which script writes a result, what it reads, what it imports.
  generates: ['code', 'artifact'],
  reads: ['code', 'dataset'],
  imports: ['code', 'code'],
  at_commit: ['code', 'commit'],
  realizes: ['code', 'claim'],
}
const url = z.url({ protocol: /^https?$/ }).max(1024)
const metrics = z.record(z.string().max(80), z.union([z.number(), z.string().max(80)])).default({})
const nodeBase = { title, summary: z.string().trim().max(1600).default(''), origin: z.enum(['scan']).optional() }
export const nodeInput = z.discriminatedUnion('kind', [
  z.object({ ...nodeBase, kind: z.literal('claim'), selection }),
  z.object({
    ...nodeBase, kind: z.literal('artifact'), source: url.optional(), file: z.string().max(240).optional(),
    label: z.string().max(120).optional(), metric: z.string().trim().max(120).default(''), metrics,
    localPath: z.string().max(400).optional(),
  }),
  z.object({
    ...nodeBase, kind: z.literal('code'), path: z.string().trim().min(1).max(400), language: z.string().max(40).default(''),
    role: z.string().max(40).default('library'), lines: z.number().int().min(0).default(0),
    defs: z.array(z.object({ kind: z.string().max(20), name: z.string().max(120), line: z.number().int().min(0) })).max(80).default([]),
    args: z.array(z.string().max(80)).max(60).default([]),
  }),
  z.object({
    ...nodeBase, kind: z.literal('run'), runId: z.string().trim().min(1).max(180), source: url.optional(),
    config: z.record(z.string().max(80), z.unknown()).default({}), metrics, status: z.string().max(40).optional(),
  }),
  z.object({
    ...nodeBase, kind: z.literal('commit'), repo: url.optional(), source: url.optional(),
    commit: z.string().trim().regex(/^(?:[a-f\d]{7,40}|[a-f\d]{64})$/i), path: z.string().max(240).optional(),
  }),
  z.object({ ...nodeBase, kind: z.literal('dataset'), source: url.optional(), version: z.string().trim().min(1).max(180) }),
])
export const edgeInput = z.object({ kind: z.enum(Object.keys(edgeTypes)), from: uuid, to: uuid })

export function checkEdge(graph, edge) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]))
  const [fromKind, toKind] = edgeTypes[edge.kind]
  requireValue(nodes.get(edge.from)?.kind === fromKind && nodes.get(edge.to)?.kind === toKind,
    `关系 ${edge.kind} 只能从 ${fromKind} 指向 ${toKind} / ${edge.kind} must link ${fromKind} → ${toKind}`)
}

export function traceEvidence(graph, claimIds) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]))
  const incoming = new Map()
  const outgoing = new Map()
  for (const edge of graph.edges) {
    const inbound = incoming.get(edge.to) ?? []
    inbound.push(edge)
    incoming.set(edge.to, inbound)
    const outbound = outgoing.get(edge.from) ?? []
    outbound.push(edge)
    outgoing.set(edge.from, outbound)
  }
  return claimIds.filter(id => nodes.get(id)?.kind === 'claim').map(id => ({
    claim: nodes.get(id),
    code: (incoming.get(id) ?? []).filter(edge => edge.kind === 'implements' || edge.kind === 'realizes').map(edge => nodes.get(edge.from)),
    evidence: (incoming.get(id) ?? []).filter(edge => edge.kind === 'supports').map(edge => ({
      artifact: nodes.get(edge.from),
      scripts: (incoming.get(edge.from) ?? []).filter(edge => edge.kind === 'generates').map(writer => nodes.get(writer.from)),
      runs: (incoming.get(edge.from) ?? []).filter(edge => edge.kind === 'produces').map(producer => ({
        run: nodes.get(producer.from),
        inputs: (outgoing.get(producer.from) ?? []).filter(edge => edge.kind.startsWith('uses_'))
          .map(input => nodes.get(input.to)),
      })),
    })),
  }))
}

/** The language a person's agents write in, as a model is told it (chosen on the Account page; English unless chosen). */
export const tongueOf = user => user?.agentLanguage === 'zh' ? 'Chinese (简体中文)' : 'English'
