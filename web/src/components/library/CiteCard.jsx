import { useEffect, useMemo, useState } from 'react'
import { usage } from '../../usage.js'
import { Check, Copy, Loader2, RefreshCw, X } from 'lucide-react'
import { post } from '../../api.js'
import { ProjectPicker } from './ProjectPicker.jsx'
import { useI18n } from '../../i18n.js'
import { followIdentity } from '../../desktop.js'
import { BIB_TARGETS, bibEntry, entryIssues, targetName } from '@shared/bibformat.js'

const stored = (key, initial) => { try { return localStorage.getItem(key) ?? initial } catch { return initial } }
const remember = (key, value) => { try { localStorage.setItem(key, value) } catch { /* private mode */ } }

/**
 * How one item is cited: its key, the entry it makes for a chosen submission
 * target (as it would be written into a project's .bib), what that entry still
 * lacks, whether it is a preprint — with the lookup of its published version —
 * and the button that puts it into a project's bibliography.
 */
export function CiteCard({ item, canEdit, onChanged, onNotice, onError }) {
  const { t, lang } = useI18n()
  const [target, setTarget] = useState(() => stored('miraleaf.lib.target', 'plain'))
  const [manualCopy, setManualCopy] = useState('')
  const [busy, setBusy] = useState('')
  const [found, setFound] = useState(null)
  const [copied, setCopied] = useState('')
  useEffect(() => { remember('miraleaf.lib.target', target) }, [target])
  useEffect(() => { setFound(null) }, [item.id])
  const entry = useMemo(() => bibEntry(item, { target }), [item, target])
  const issues = useMemo(() => entryIssues(item, { target }), [item, target])
  async function copy(what, text) {
    setManualCopy('')
    setCopied('')
    try {
      await navigator.clipboard.writeText(text)
      usage('library.cite')
      setCopied(what)
      setTimeout(() => setCopied(''), 1400)
    } catch { usage('library.cite','error'); setManualCopy(text) }
  }

  async function lookUp(apply) {
    setBusy('lookup')
    try {
      const answer = await post(`/api/library/items/${item.id}/published`, { apply })
      // Its identity is its DOI now: a PDF this computer keeps for it follows.
      if (answer.applied) { await followIdentity(answer.item); onNotice(t('libUpdated')); await onChanged() }
      setFound(answer)
    } catch (problem) { onError(problem.message) } finally { setBusy('') }
  }

  async function addTo(project) {
    setBusy('project')
    try {
      const answer = await post(`/api/projects/${project.id}/bibliography/import`, { itemIds: [item.id] })
      const result = answer.results[0]
      if (result.previousKey) await followIdentity({ item: { key: result.itemKey }, previousKey: result.previousKey })
      remember('miraleaf.lib.project', project.id)
      onNotice(`${result.status === 'existing' ? t('refsExisting') : t('libAddedTo').replace('{project}', project.name).replace('{file}', answer.file)} · \\cite{${result.key}}`)
      if (result.published) await onChanged()
    } catch (problem) { onError(problem.message) } finally { setBusy('') }
  }

  const lacks = [...issues.missing, ...issues.weak]
  return (
    <div className="lib-cite">
      <div className="row gap-s">
        <button className="lib-key" title={t('libCopyKey')} onClick={() => copy('key', `\\cite{${entry.key}}`)}>
          {copied === 'key' ? <Check size={11} /> : <Copy size={11} />}<code>{entry.key}</code>
        </button>
        <span className="grow" />
        {issues.preprint
          ? <span className="lib-mark warn">{t('refsPreprint')}</span>
          : lacks.length === 0 && item.kind === 'paper' && <span className="lib-mark ok"><Check size={10} />{t('libComplete')}</span>}
        {lacks.length > 0 && <span className={`lib-mark ${issues.missing.length ? 'error' : ''}`} title={lacks.map(field => t(`refsField_${field}`)).join(lang === 'zh' ? '、' : ', ')}>{t('libLacks')} {lacks.map(field => t(`refsField_${field}`)).join(lang === 'zh' ? '、' : ', ')}</span>}
      </div>
      {item.kind === 'paper' && (issues.preprint || lacks.includes('pages') || found) && (
        <div className="lib-published small">
          {!found && <button className="tiny" disabled={Boolean(busy)} onClick={() => lookUp(false)}>{busy === 'lookup' ? <Loader2 size={11} className="spin" /> : <RefreshCw size={11} />}{t('libCheckPublished')}</button>}
          {found && !found.found && <span className="muted" title={(found.failures ?? []).join('\n')}>{found.failures?.length ? t('refsUnreachable') : t('libNoPublished')}</span>}
          {found?.found && (
            <>
              <span className="grow ellipsis" title={found.url ?? ''}><strong>{found.item.venue}</strong> · {(found.item.date ?? '').slice(0, 4)}{found.item.pages ? ` · ${found.item.pages}` : ''} <span className="muted">· {t('libPublishedFrom')} {found.source}</span></span>
              {found.duplicate && <span className="muted">{t('libDuplicate')}</span>}
              {found.applied && <span className="lib-mark ok"><Check size={10} />{t('libUpdated')}</span>}
              {canEdit && !found.applied && !found.duplicate && found.changes.length > 0 && <button className="tiny primary" disabled={Boolean(busy)} onClick={() => lookUp(true)}>{busy === 'lookup' && <Loader2 size={11} className="spin" />}{t('libUpdate')}</button>}
            </>
          )}
        </div>
      )}
      <div className="row gap-s">
        <select className="tiny" value={target} title={t('refsTarget')} onChange={event => { setTarget(event.target.value); setManualCopy(''); setCopied('') }}>
          {BIB_TARGETS.map(option => <option key={option.id} value={option.id}>{targetName(option, lang)}</option>)}
        </select>
        <span className="grow" />
        <button className="ghost tiny" title={t('libCopyBib')} onClick={() => copy('bib', entry.text)}>{copied === 'bib' ? <Check size={11} /> : <Copy size={11} />}BibTeX</button>
        <ProjectPicker busy={!!busy} onPick={addTo} />
      </div>
      {manualCopy && <>
        <div className="row gap-s small"><span className="grow" role="alert">{t('libManualCopy')}</span>
          <button className="tiny ghost" aria-label={t('uxClose')} onClick={() => setManualCopy('')}><X size={12}/></button>
        </div>
        <textarea className="lib-entry" readOnly autoFocus onFocus={event => event.target.select()} aria-label={t('libManualCopy')} value={manualCopy} />
      </>}
      <details className="lib-source">
        <summary>{t('libBibSource')}</summary>
        <pre className="lib-entry">{entry.text}</pre>
      </details>
    </div>
  )
}
