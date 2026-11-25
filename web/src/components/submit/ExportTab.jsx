import { useState } from 'react'
import { AlertTriangle, Check, FileArchive, FileText, Info, Loader2 } from 'lucide-react'
import { useI18n } from '../../i18n.js'
import { AiUseCard } from './AiUseCard.jsx'
import './export.css'

/** How many places of one kind of loss are listed before "+n". */
const SHOWN = 12

/**
 * Exports: the paper as a Word file (made in the browser: web/src/export/docx.js)
 * and the source archive. After a Word export, what did not survive as
 * editable content is listed by kind; a place jumps to its source.
 */
export function ExportTab({ projectId, project, files, onJump, refreshKey }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(null)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  async function word() {
    setBusy(true)
    setError('')
    setResult(null)
    setProgress(null)
    try {
      // The converter (KaTeX → Office Math, pdf.js) is loaded when it is first asked for.
      const { exportProjectDocx } = await import('../../export/docx.js')
      setResult(await exportProjectDocx({ projectId, project, files, onProgress: setProgress }))
    } catch (problem) {
      console.error('[export]', problem)
      setError(`${t('exportFailed')}: ${problem?.message ?? problem}`)
    } finally { setBusy(false) }
  }

  const report = result?.report
  const places = list => list.filter(item => item.file)
  const kinds = report ? [
    ['exportRasterised', report.rasterised, item => item.type ?? item.name],
    ['exportApproximate', report.approximate, item => item.type],
    ['exportMath', report.mathFallbacks, item => item.error],
    ['exportSkipped', report.skipped, item => `${item.type}: ${item.reason}`],
    ['exportMissingImages', report.missingImages, item => `${item.name}: ${item.reason}`],
    ['exportMissingCitations', report.missingCitations.map(key => ({ label: key })), () => ''],
    ['exportUnknown', report.unknownCommands.map(item => ({ label: `\\${item.name}${item.count > 1 ? ` ×${item.count}` : ''}` })), () => ''],
  ].filter(([, list]) => list.length) : []

  return (
    <div className="panel-scroll export-tab">
      <div className="export-actions">
        <button className="small primary" data-export="word" disabled={busy || !project?.main} onClick={word}>
          {busy ? <Loader2 size={13} className="spin" /> : <FileText size={13} />}{t('exportWord')}
        </button>
        <a className="button small" data-export="zip" href={`/api/projects/${projectId}/zip`} download><FileArchive size={13} />{t('exportZip')}</a>
      </div>
      {busy && (
        <div className="export-state small muted">
          <span>{progress?.total ? `${t('exportWorking')} ${progress.done}/${progress.total}` : t('exportReading')}</span>
          <span className="export-bar"><i style={{ width: `${progress?.total ? Math.round(100 * progress.done / progress.total) : 6}%` }} /></span>
        </div>
      )}
      {error && <div className="error-box small" style={{ marginTop: 10 }}>{error}</div>}
      {report && (
        <>
          <div className="export-state small" data-export="done">
            <Check size={13} /><span className="strong">{t('exportDone')}</span><span className="muted">{result.name} · {Math.max(1, Math.round(result.size / 1024))} KB</span>
            {!kinds.length && <span className="role-pill owner">{t('exportClean')}</span>}
          </div>
          <ul className="export-report">
            {kinds.map(([key, list, describe]) => (
              <li key={key} data-kind={key}>
                <div className="export-kind"><AlertTriangle size={13} /><b>{list.length}</b><span>{t(key)}</span></div>
                <div className="export-where">
                  {list.slice(0, SHOWN).map((item, index) => item.file
                    ? <button key={index} className="tiny" title={describe(item)} onClick={() => onJump?.(item.file, item.line)}>{item.file.split('/').pop()}:{item.line}</button>
                    : <span key={index} className="role-pill" style={{ marginLeft: 0 }}>{item.label}</span>)}
                  {list.length > SHOWN && <span className="muted small">+{list.length - SHOWN}</span>}
                </div>
              </li>
            ))}
            {report.notes.map(code => <li key={code} data-note={code}><div className="export-kind muted"><Info size={13} /><span>{t(`exportNote_${code}`)}</span></div></li>)}
          </ul>
        </>
      )}
      <AiUseCard projectId={projectId} refreshKey={refreshKey} />
    </div>
  )
}
