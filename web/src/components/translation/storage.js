import { sha256 } from '../../../../shared/layout-profile.js'

// 桌面文献库按内容寻址。浏览器按文件字节区分版本，避免同名文件或复用 PDF ID 的修订稿误用译文。
export async function translationKey(userId, itemId, source) {
  let version = source.url?.match(/^miraleaf-library:\/\/pdf\/([a-f0-9]{64})\.pdf$/)?.[1]
  if (!version) {
    const bytes = source.data ?? new Uint8Array(await (await fetch(source.url)).arrayBuffer())
    if (crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      version = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    } else {
      // 自托管 HTTP 环境没有 Web Crypto。分块处理以限制临时字符串大小。
      const chunks = []
      for (let i = 0; i < bytes.length; i += 32768) chunks.push(sha256(String.fromCharCode(...bytes.subarray(i, i + 32768))))
      version = sha256(chunks.join(''))
    }
  }
  return [1, userId, itemId, version]
}

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('miraleaf-paper-translations', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('pages')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// 一批一存，等事务提交再报告成功。只保存在当前站点的 IndexedDB。
export async function translationPages(key, record) {
  const db = await open()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('pages', record ? 'readwrite' : 'readonly')
      const store = tx.objectStore('pages')
      const request = record ? store.put(record, [...key, record.index])
        : store.getAll(IDBKeyRange.bound([...key, 1], [...key, Infinity]))
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}
