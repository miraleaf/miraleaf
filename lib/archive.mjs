import { zip } from 'fflate'
import { fromBuffer } from 'yauzl'
import { checkFile, checkFileTree, fileType, HttpError, maxAsset, maxFiles, maxProjectBytes, maxText, projectPath, requireValue } from './model.mjs'
import { findMainFile } from '../shared/paper-collab.js'

export const maxUpload = 80 * 1024 * 1024

/**
 * Zip a project off the event loop (fflate compresses in worker threads).
 * Images, PDFs and fonts are already compressed and are stored as they are.
 */
export function archiveFiles(files, options = {}) {
  return new Promise((resolve, reject) => zip(Object.fromEntries(files.map(file => [
    file.path, file.type === 'text' ? [Buffer.from(file.text), { level: 6 }] : [file.data, { level: 0 }],
  ])), options, (error, bytes) => error ? reject(error) : resolve(Buffer.from(bytes))))
}

/**
 * The projects of an uploaded archive: `{ projects: [{ name, files, main }], skipped }`. `name` is the folder a project
 * came from when the archive holds several, null for the one project of an ordinary archive; `skipped` lists the
 * paths that were left out and that their owner may miss (a file type a project does not hold, a name a project path
 * cannot have, a file beside the projects' folders) — not what a TeX run leaves behind, which is dropped silently.
 */
export async function importArchive(bytes) {
  try {
    return await readArchive(bytes)
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(400, `无法读取压缩包 / unreadable zip: ${error.message}`)
  }
}

// What a TeX run writes next to the sources: every export of a working folder is full of it.
const BUILD_LEFTOVER = /\.(?:aux|log|out|toc|lof|lot|fls|fdb_latexmk|blg|bcf|run\.xml|nav|snm|vrb|idx|ilg|ind|xdv|dvi|synctex(?:\.gz)?|synctex\(busy\))$/i
// Files that belong to a paper's sources: beside a folder, they say the folder is a part of one project and not a project.
const SOURCE_LIKE = /\.(?:tex|ltx|sty|cls|bst|bib|bbl|bbx|cbx|def|cfg|clo|tikz|pgf|png|jpe?g|gif|pdf|eps|ps|svg|ttf|otf)$/i
const TEX_SOURCE = /\.(?:tex|ltx|sty|cls)$/i
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Where the projects of an archive are. An export is often one project inside a folder named after it (a compile
 * from the archive's top then finds none of its \input files), or every project of an account, a folder each, with
 * archival files beside them. Going down from the top: a folder with a \documentclass file directly in it is a
 * project; one whose only content is a single folder (and loose files that are no sources) is a wrapper around it;
 * one whose folders each hold a \documentclass file, with no sources beside them, holds that many projects. Anything
 * else is one project as it stands: sources beside the folders, a folder without a \documentclass file (shared
 * figures or macros), or a source that names one of the folders in a path (`\input{paper/intro}`), which is a
 * project compiled from above its folders.
 */
export function archiveProjects(files) {
  const roots = new Set(files.filter(file => file.type === 'text' && /\.tex$/i.test(file.path) && /^[^%\n]*\\documentclass/m.test(file.text)).map(file => file.path))
  const strip = (list, prefix) => list.map(file => ({ ...file, path: file.path.slice(prefix.length) }))
  const beside = []
  let dir = ''
  for (;;) {
    const inside = files.filter(file => file.path.startsWith(dir))
    const direct = inside.filter(file => !file.path.slice(dir.length).includes('/'))
    const folders = new Map()
    for (const file of inside) {
      const rest = file.path.slice(dir.length)
      const cut = rest.indexOf('/')
      if (cut > 0) folders.set(rest.slice(0, cut), [...(folders.get(rest.slice(0, cut)) ?? []), file])
    }
    const holding = [...folders].filter(([, list]) => list.some(file => roots.has(file.path))).map(([name]) => name)
    if (direct.some(file => roots.has(file.path)) || !holding.length) break
    if (holding.length < folders.size || direct.some(file => SOURCE_LIKE.test(file.path))) break
    const named = new RegExp(`\\{(?:\\./)?(?:${[...folders.keys()].map(escapeRegExp).join('|')})/`)
    if (inside.some(file => file.type === 'text' && TEX_SOURCE.test(file.path) && named.test(file.text))) break
    beside.push(...direct.map(file => file.path))
    if (holding.length > 1) return { projects: holding.map(name => ({ name, files: strip(folders.get(name), `${dir}${name}/`) })), beside }
    dir += `${holding[0]}/`
  }
  return { projects: [{ name: null, files: strip(files.filter(file => file.path.startsWith(dir)), dir) }], beside }
}

async function readArchive(bytes) {
  const zip = await new Promise((resolve, reject) =>
    fromBuffer(Buffer.from(bytes), { lazyEntries: true, strictFileNames: true }, (error, zip) => error ? reject(error) : resolve(zip)))
  const files = []
  const skipped = []
  let total = 0
  let count = 0
  try {
    for await (const entry of zip.eachEntry()) {
      count += 1
      requireValue(count <= maxFiles * 4, '压缩包中的条目过多', 413)
      const name = entry.fileName
      const fileMode = (entry.externalFileAttributes >>> 16) & 0o170000
      requireValue(fileMode === 0 || fileMode === 0o100000 || fileMode === 0o040000, '压缩包含有特殊文件')
      if (name.endsWith('/') || name.startsWith('__MACOSX/') || name.split('/').some(part => part.startsWith('.'))) continue
      if (BUILD_LEFTOVER.test(name)) continue
      const type = fileType(name)
      // One file a project cannot hold does not keep the rest of the archive out: it is left out and named in the answer.
      let valid = Boolean(type)
      if (valid) try { projectPath(name) } catch { valid = false }
      if (!valid) { skipped.push(name); continue }
      total += entry.uncompressedSize
      requireValue(total <= maxProjectBytes && entry.uncompressedSize <= (type === 'text' ? maxText : maxAsset),
        '压缩包解包后超过大小上限', 413)
      const stream = await new Promise((resolve, reject) =>
        zip.openReadStream(entry, (error, stream) => error ? reject(error) : resolve(stream)))
      const chunks = []
      let seen = 0
      for await (const chunk of stream) {
        seen += chunk.byteLength
        requireValue(seen <= entry.uncompressedSize, '压缩包大小与目录记录不符')
        chunks.push(chunk)
      }
      files.push(checkFile(name, Buffer.concat(chunks)))
    }
  } finally {
    zip.close()
  }
  const { projects, beside } = archiveProjects(files)
  for (const project of projects) {
    // A .bbl is the bibliography only of a project that came without its .bib (sources as sent to a preprint server).
    // Beside a .bib it is what an earlier run left, and TeX would read it before the one BibTeX makes from the .bib.
    if (project.files.some(file => /\.bib$/i.test(file.path))) project.files = project.files.filter(file => !/\.bbl$/i.test(file.path))
    const texts =Object.fromEntries(project.files.filter(file => file.type === 'text').map(file => [file.path, file.text]))
    project.main = findMainFile(project.files.map(file => file.path), texts)
    requireValue(project.main, '压缩包中没有 .tex 文件 / no .tex file in the zip')
    requireValue(project.files.length <= maxFiles, '文件数量超过上限 / too many files', 413)
    checkFileTree(project.files)
  }
  return { projects, skipped: [...skipped, ...beside] }
}
