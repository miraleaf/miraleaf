import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { engine, requireValue } from './model.mjs'

/**
 * Project templates: one directory per template under templates/. Its
 * `template.json` describes it for the gallery (group, names in both
 * languages, the interface language it is offered in when only that one's
 * users would pick it, the TeX engine it needs, the kind of reader that judges
 * such a document, the limits it is written to, the pages shown as its
 * preview) and is not copied into the project, nor is its `preview/` folder
 * (images of those pages, made by bin/template-previews.mjs).
 */
const dir = fileURLToPath(new URL('../templates/', import.meta.url))
const MANIFEST = 'template.json'
export const PREVIEW_DIR = 'preview'
const MEDIA = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', pdf: 'application/pdf', eps: 'application/postscript', gif: 'image/gif' }

/** Gallery groups, in the order they are shown. */
export const GROUPS = ['paper', 'application', 'thesis', 'contest', 'career']

const words = z.object({ zh: z.string().min(1), en: z.string().min(1) })
const manifest = z.object({
  group: z.enum(GROUPS),
  order: z.number().default(0),
  name: words,
  about: words.optional(),
  // A template written in a language only that interface's users would pick (a Chinese thesis): the gallery offers
  // it in that interface language alone.
  lang: z.enum(['zh', 'en']).optional(),
  engine: engine.default('pdflatex'),
  reader: z.string().regex(/^[a-z-]+$/).optional(),
  limits: z.object({ words: z.number().int().positive().optional(), pages: z.number().int().positive().optional() }).optional(),
  // The pages bin/template-previews.mjs draws (the first three when not given; none for an empty list).
  preview: z.array(z.number().int().positive()).max(4).optional(),
})

let listed = null

/** The page numbers of a template that have an image in its preview folder, in order. */
function previewPages(key) {
  const folder = path.join(dir, key, PREVIEW_DIR)
  if (!fs.existsSync(folder)) return []
  return fs.readdirSync(folder).map(name => name.match(/^([1-9]\d*)\.webp$/)?.[1]).filter(Boolean).map(Number).sort((a, b) => a - b)
}

/**
 * Every template with a manifest, grouped and ordered as the gallery shows them; `preview` lists the pages that have
 * an image (served by `previewFile`).
 */
export function listTemplates() {
  listed ??= fs.readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^[a-z0-9-]+$/.test(entry.name) && fs.existsSync(path.join(dir, entry.name, MANIFEST)))
    .map(entry => ({ key: entry.name, ...manifest.parse(JSON.parse(fs.readFileSync(path.join(dir, entry.name, MANIFEST), 'utf8'))), preview: previewPages(entry.name) }))
    .sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || a.order - b.order || a.key.localeCompare(b.key))
  return listed
}

/** The image of one preview page of a template, or null. */
export function previewFile(key, page) {
  const template = listTemplates().find(entry => entry.key === key)
  return template?.preview.includes(Number(page)) ? path.join(dir, key, PREVIEW_DIR, `${Number(page)}.webp`) : null
}

/** The files of a template as Miraleaf file records, and the engine a project made from it compiles with. */
export function loadTemplate(name) {
  const root = path.join(dir, name)
  requireValue(/^[a-z0-9-]+$/.test(name) && fs.existsSync(root), '模板不存在 / unknown template', 404)
  const files = []
  const walk = (current, prefix) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || (!prefix && (entry.name === MANIFEST || entry.name === PREVIEW_DIR))) continue
      const full = path.join(current, entry.name)
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(full, rel)
      else {
        const data = fs.readFileSync(full)
        const media = MEDIA[entry.name.split('.').pop().toLowerCase()]
        files.push(media ? { path: rel, type: media, data } : { path: rel, type: 'text', text: data.toString('utf8') })
      }
    }
  }
  walk(root, '')
  const info = listTemplates().find(template => template.key === name)
  return { files, engine: info?.engine ?? 'pdflatex', limits: info?.limits ?? null }
}

/**
 * A template's limits as a submission profile (shared/submission.js), which the Submit panel checks a project against.
 * They are guidelines there, not hard limits: programmes set their own lengths, and a contest's page rule leaves out
 * pages (an appendix, a report on AI use) that the page count of the PDF includes.
 */
export function limitsProfile(limits) {
  const mapped = { ...(limits?.words ? { mainWords: limits.words } : {}), ...(limits?.pages ? { pages: limits.pages } : {}) }
  return Object.keys(mapped).length ? { preset: 'custom', limits: mapped, soft: Object.keys(mapped) } : null
}
