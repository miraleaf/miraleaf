import { Modal } from './Modal.jsx'
import { useEffect, useState } from 'react'
import { Library, RefreshCw, X } from 'lucide-react'
import { del, get, post } from '../api.js'
import { useI18n } from '../i18n.js'

/**
 * Collections this project cites from. Their items are written to
 * library.bib with fixed citation keys, so \cite{…} completes from them and
 * the paper compiles with them; the Library stays the place to edit entries.
 */
export function ProjectLibrary({ project, onClose }) {
  const { t } = useI18n()
  const [mounted, setMounted] = useState([])
  const [mine, setMine] = useState([])
  const [choice, setChoice] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const canEdit = project.role !== 'viewer'

  const load = async () => {
    const [list, library] = await Promise.all([get(`/api/projects/${project.id}/library`), get('/api/library')])
    setMounted(list)
    setMine(library.collections)
  }
  useEffect(() => { load().catch(problem => setError(problem.message)) }, [project.id])

  const run = async action => {
    setError('')
    try {
      const result = await action()
      setMessage(t('libBibWritten').replace('{n}', result.entries))
      await load()
    } catch (problem) { setError(problem.message) }
  }
  const available = mine.filter(collection => !mounted.some(entry => entry.id === collection.id))

  return (
    <Modal label={t('libReferences')} onClose={onClose}>
      <div className="modal" onClick={event => event.stopPropagation()}>
        <div className="row between"><h3 className="serif"><Library size={17} /> {t('libReferences')}</h3><button className="ghost tiny" aria-label={t('uxClose')} onClick={onClose}><X size={14} /></button></div>
        <p className="muted small">{t('libReferencesHint')}</p>
        <table className="mini-table"><tbody>
          {mounted.map(entry => (
            <tr key={entry.id}>
              <td>{entry.personal ? `${t('libPersonal')} (${entry.addedByName})` : entry.name}</td>
              <td className="muted small">{entry.items} · {entry.addedByName}</td>
              <td>{canEdit && <button className="ghost small danger" onClick={() => run(() => del(`/api/projects/${project.id}/library/${entry.id}`))}>{t('libUnmount')}</button>}</td>
            </tr>
          ))}
          {mounted.length === 0 && <tr><td className="muted small">{t('libNoMounted')}</td></tr>}
        </tbody></table>
        {canEdit && (
          <div className="row gap-s">
            <select className="grow" value={choice} onChange={event => setChoice(event.target.value)}>
              <option value="">{t('libChooseCollection')}</option>
              {available.map(collection => <option key={collection.id} value={collection.id}>{collection.personal ? t('libPersonal') : collection.name} ({collection.items})</option>)}
            </select>
            <button className="primary" disabled={!choice} onClick={() => run(() => post(`/api/projects/${project.id}/library`, { collectionId: choice })).then(() => setChoice(''))}>{t('libMount')}</button>
            {mounted.length > 0 && <button onClick={() => run(() => post(`/api/projects/${project.id}/library/sync`))}><RefreshCw size={14} />{t('libRefreshBib')}</button>}
          </div>
        )}
        {choice && mine.find(collection => collection.id === choice)?.personal && <p className="notice-box small">{t('libPersonalMountWarning')}</p>}
        {message && <p className="small leaf">{message} <code>\bibliography{'{'}library{'}'}</code></p>}
        {error && <div className="error-box">{error}</div>}
      </div>
    </Modal>
  )
}
