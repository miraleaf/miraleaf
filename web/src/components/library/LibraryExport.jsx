import { useEffect, useState } from 'react'
import { Download, X } from 'lucide-react'
import { BIB_TARGETS, formatBib, targetName } from '@shared/bibformat.js'
import { api } from '../../api.js'
import { useI18n } from '../../i18n.js'

// 只下载已经生成的内容。直接打开 API 地址会让桌面窗口停在原始数据或错误页。
function download(collection, extension, content, type) {
  const name = collection?.personal ? 'library' : collection?.name ?? 'library'
  const stem = Array.from(name.replace(/[\\/:*?"<>|\s]+/g, ' ').trim()).slice(0, 60).join('') || 'library'
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content], { type: type + ';charset=utf-8' }))
  link.download = `${stem}.${extension}`
  try { link.click() } finally { setTimeout(() => URL.revokeObjectURL(link.href), 2000) }
  return link.download
}

export function BibExport({ collection, items, bulk = false, onNotice, onError }) {
  const { t, lang } = useI18n()
  const label = t(bulk ? 'libBulkBib' : 'libListBib').replace('{n}', items.length)
  function exportBib(target) {
    if (!target || !items.length) return
    try {
      const file = download(collection, 'bib', formatBib(items, { target }), 'application/x-bibtex')
      onNotice(t('libDownloadStarted').replace('{n}', items.length).replace('{file}', file))
    } catch (problem) { onError(problem.message) }
  }
  return <select className={bulk ? 'tiny' : 'small library-export'} value="" disabled={!items.length}
    aria-label={label} title={label} onChange={event => exportBib(event.target.value)}>
    <option value="" disabled>⤓ BibTeX</option>
    {BIB_TARGETS.map(option => <option key={option.id} value={option.id}>{targetName(option, lang)}</option>)}
  </select>
}

export function GraphExport({ collection, empty, onNotice, onError }) {
  const { t } = useI18n()
  const [request, setRequest] = useState(null)
  // 切换文献集或离开文献库后，不再弹出上一个文献集的保存窗口。
  useEffect(() => () => request?.abort(), [request])
  async function exportGraph() {
    const controller = new AbortController()
    setRequest(controller)
    onError('')
    onNotice('')
    try {
      const data = await api('GET', `/api/library/collections/${collection.id}/export.jsonld`, undefined, { signal: controller.signal })
      if (controller.signal.aborted) return
      if (!Array.isArray(data?.['@graph']) || !data['@context']) throw new Error(t('libGraphInvalid'))
      const file = download(collection, 'jsonld', JSON.stringify(data, null, 2), 'application/ld+json')
      onNotice(t('libDownloadStarted').replace('{n}', data['@graph'].length).replace('{file}', file))
    } catch (problem) {
      if (!controller.signal.aborted) onError(`${t('libGraphFailed')} ${problem.message}`)
    } finally { setRequest(null) }
  }
  if (request) return <button className="small" onClick={() => request.abort()}><X size={14} />{t('libCancelExport')}</button>
  return <button className="small" disabled={empty} aria-label={t('libExportGraph')} title={t('libGraphHint')} onClick={exportGraph}>
    <Download size={14} /><span className="library-graph-label">{t('libFullGraph')}</span><span className="muted">JSON-LD</span>
  </button>
}
