import { useEffect, useRef, useState } from 'react'
import { api, serverOffline } from '../../api.js'
import { translationRequests } from '../../../../shared/paper-translation.js'
import { pageTextReader } from './pdfBlocks.js'
import { translationKey, translationPages } from './storage.js'

const initial = { records: {}, shown: false, loaded: false, error: '', busy: false, stopping: false, temporary: false }
const finished = record => record && record.answers.length === record.count

export function usePaperTranslation({ userId, itemId, pages, source, pageNumber }) {
  const [state, setState] = useState(initial)
  const active = useRef(null)
  useEffect(() => {
    setState(initial)
    if (!userId || !pages.length) return
    const session = { running: false, stop: false }
    active.current = session
    async function restore() {
      let records = {}, temporary = false
      try {
        session.key = await translationKey(userId, itemId, source)
        const saved = await translationPages(session.key)
        records = Object.fromEntries(saved.map(record => [record.index, record]))
      } catch { temporary = true }
      if (active.current === session) setState({ ...initial, loaded: true, temporary, records })
    }
    restore()
    return () => {
      // 退出阅读器后只落盘已发出的这一批，不再发送后续文字。
      session.stop = true
      active.current = null
    }
  }, [userId, itemId, pages, source])

  const { records, shown, loaded, busy, stopping, temporary, error } = state
  const completed = Object.values(records).filter(finished)
  const skipped = completed.filter(record => !record.count).length
  const done = loaded && completed.length === pages.length
  const available = completed.length > skipped
  const started = Object.values(records).some(record => record.answers.length)
  function update(changes) { setState(previous => ({ ...previous, ...changes })) }

  async function run() {
    const session = active.current
    if (!session || session.running || done || !loaded) return
    session.running = true
    session.stop = false
    const report = changes => { if (session === active.current) update(changes) }
    report({ busy: true, shown: true, error: '' })
    let current = records
    async function save(record) {
      current = { ...current, [record.index]: record }
      if (session.key) {
        try { await translationPages(session.key, record) }
        catch { report({ temporary: true }) }
      }
      report({ records: current })
    }
    try {
      // 优先当前页，随后读完其余各页。串行请求，失败与暂停都保留完整批次。
      const order = [pages[pageNumber - 1], ...pages.filter(page => page.index !== pageNumber)]
      const extract = pageTextReader(pages)
      for (const entry of order) {
        const { index } = entry
        if (session.stop) break
        let record = current[index]
        if (finished(record)) continue
        if (!record) {
          const blocks = await extract(entry)
          const count = blocks.reduce((total, block) => total + block.sentences.length, 0)
          record = { index, blocks, count, answers: [] }
        }
        if (session.stop) break
        if (!record.count) { await save(record); continue }
        for (const request of translationRequests(record.blocks, record.answers.length)) {
          if (session.stop) break
          const { translations } = await api('POST', `/api/library/items/${itemId}/translate`, { page: index, ...request })
          record = { ...record, answers: [...record.answers, ...translations] }
          await save(record)
        }
      }
    } catch (problem) {
      report({ error: serverOffline() || problem.name === 'TypeError' ? '网络连接中断' :
        problem.status && problem.status < 500 ? problem.message : '未能完成翻译' })
    } finally {
      session.running = false
      report({ busy: false, stopping: false })
    }
  }

  return {
    loaded, available, done, started, shown, busy, stopping, temporary, error, skipped, run,
    progress: `${completed.length}/${pages.length}`,
    toggle: () => update({ shown: !shown }),
    pause: () => { active.current.stop = true; update({ stopping: true }) },
    records: shown ? records : null,
  }
}
