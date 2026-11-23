import { zip } from 'fflate'
import { fromBuffer } from 'yauzl'
import { checkFile, checkFileTree, fileType, HttpError, maxAsset, maxFiles, maxProjectBytes, maxText, projectPath, requireValue } from './model.mjs'
import { findMainFile } from '../shared/paper-collab.js'

export const maxUpload = 80 * 1024 * 1024

/**
 * Zip a project off the event loop (fflate compresses in worker threads).
 * Images, PDFs and fonts are already compressed and are stored as they are.
 */
export function archiveFiles(files) {
  return new Promise((resolve, reject) => zip(Object.fromEntries(files.map(file => [
    file.path, file.type === 'text' ? [Buffer.from(file.text), { level: 6 }] : [file.data, { level: 0 }],
  ])), (error, bytes) => error ? reject(error) : resolve(Buffer.from(bytes))))
}

export async function importArchive(bytes) {
  try {
    return await readArchive(bytes)
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(400, `无法读取压缩包 / unreadable zip: ${error.message}`)
  }
}

async function readArchive(bytes) {
  const zip = await new Promise((resolve, reject) =>
    fromBuffer(Buffer.from(bytes), { lazyEntries: true, strictFileNames: true }, (error, zip) => error ? reject(error) : resolve(zip)))
  const files = []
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
      projectPath(name)
      const type = fileType(name)
      if (!type) continue
      requireValue(files.length < maxFiles, '文件数量超过上限', 413)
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
  const names = files.map(file => file.path)
  const main = findMainFile(names, Object.fromEntries(files.filter(file => file.type === 'text').map(file => [file.path, file.text])))
  requireValue(main, '压缩包中没有 .tex 文件')
  checkFileTree(files)
  return { files, main }
}
