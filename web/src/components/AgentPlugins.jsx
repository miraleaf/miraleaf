import { Modal } from './Modal.jsx'
import { useEffect, useRef, useState } from 'react'
import { localizedPath } from '@shared/public-pages.js'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { BookOpen, ChevronDown, ChevronRight, Download, Puzzle, Trash2, Upload, X } from 'lucide-react'
import { del, get, patch, post } from '../api.js'
import { useI18n } from '../i18n.js'

/** The text files of a dropped .zip, or one markdown file, as a plugin folder: [{ path, text }]. */
export async function readPluginUpload(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!/\.zip$/i.test(file.name)) return [{ path: file.name, text: strFromU8(bytes) }]
  return Object.entries(unzipSync(bytes, { filter: entry => /\.(md|json)$/i.test(entry.name) && entry.originalSize < 400_000 }))
    .map(([path, data]) => ({ path, text: strFromU8(data) }))
}

const counts = (plugin, t) => [
  plugin.playbooks.length ? `${plugin.playbooks.length}` : null,
  plugin.venues?.length ? `${plugin.venues.length} ${t('agentPluginVenues')}` : null,
  plugin.reviewers?.length ? `${plugin.reviewers.length} ${t('agentPluginReviewers')}` : null,
  plugin.rules ? t('agentPluginRules') : null,
].filter(Boolean).join(' · ')

/**
 * Agent plugins (lib/agent/agent-plugins.mjs): what a person's agents are
 * given, composed in layers — the official plugin, this server's, their own,
 * and the project's, shared by its members. Official and server plugins are
 * there to read and to download as a start; one's own and the project's are
 * imported as a .zip of a plugin folder or one markdown file. "In force"
 * shows the composition, each part with the plugin it came from.
 */
export function AgentPlugins({ projectId = null, onClose }) {
  const { t, lang } = useI18n()
  const [state, setState] = useState(null)
  const [view, setView] = useState('list')       // 'list' or 'resolved'
  const [resolved, setResolved] = useState(null)
  const [target, setTarget] = useState('mine')   // where an import goes
  const [open, setOpen] = useState(null)         // { id, plugin } of the row unfolded
  const [page, setPage] = useState(null)         // the page shown in full
  const [error, setError] = useState('')
  const input = useRef(null)
  const query = projectId ? `?project=${projectId}` : ''

  const load = () => get(`/api/sdk/plugins${query}`).then(setState).catch(problem => setError(problem.message))
  useEffect(() => { load() }, [projectId])
  useEffect(() => { if (view === 'resolved') get(`/api/sdk/plugins/resolved${query}`).then(setResolved).catch(problem => setError(problem.message)) }, [view, state])

  async function unfold(plugin) {
    setPage(null)
    if (open?.id === plugin.id) return setOpen(null)
    try { setOpen({ id: plugin.id, plugin: await get(`/api/sdk/plugins/${plugin.id}`) }) } catch (problem) { setError(problem.message) }
  }

  async function bring(file) {
    setError('')
    try {
      await post('/api/sdk/plugins', { files: await readPluginUpload(file), ...(target === 'project' ? { project: projectId } : {}) })
      setOpen(null)
      await load()
    } catch (problem) { setError(problem.message) }
  }

  // The switch answers at once; the list is read again when the server has it.
  async function toggle(plugin, enabled) {
    const flip = list => list.map(entry => entry.id === plugin.id ? { ...entry, enabled } : entry)
    setState(current => ({ ...current, plugins: flip(current.plugins), ...(current.project ? { project: { ...current.project, plugins: flip(current.project.plugins) } } : {}) }))
    try { await patch(`/api/sdk/plugins/${plugin.id}`, { enabled }) } catch (problem) { setError(problem.message) }
    load()
  }

  async function download(plugin) {
    const full = await get(`/api/sdk/plugins/${plugin.id}`)
    const zip = zipSync(Object.fromEntries(full.files.map(file => [`${full.name}/${file.path}`, strToU8(file.text)])))
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }))
    link.download = `${full.name}.zip`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }

  const canProject = Boolean(state?.project) && state.project.role !== 'viewer'
  const groups = state ? [
    ['official', t('agentPluginOfficial'), [state.official], false],
    ...(state.server.length ? [['server', t('agentPluginServer'), state.server, false]] : []),
    ['mine', t('agentPluginMine'), state.plugins, true],
    ...(state.project ? [['project', t('agentPluginProject'), state.project.plugins, canProject]] : []),
  ] : []
  const pageRow = (key, label, hint, text, badge) => (
    <div key={key}>
      <button className={`plugin-page ${page === key ? 'on' : ''}`} onClick={() => setPage(page === key ? null : key)}>
        <span className="strong">{label}</span>{badge && <span className="role-pill">{badge}</span>}<span className="muted small">{hint}</span>
      </button>
      {page === key && text && <pre>{text}</pre>}
    </div>
  )
  const from = entry => entry.layer === 'official' ? t('agentPluginOfficial') : `${{ server: t('agentPluginServer'), personal: t('agentPluginMine'), project: t('agentPluginProject') }[entry.layer]} · ${entry.plugin}`
  return (
    <Modal label={t('agentPlugins')} onClose={onClose}>
      <div className="modal agent-plugins" onClick={event => event.stopPropagation()}>
        <div className="row gap-s">
          <Puzzle size={16} /><span className="strong grow">{t('agentPlugins')}</span>
          <a className="ghost-link small" href={localizedPath('/help/agents', lang) + '#plugins'} target="_blank" rel="noreferrer"><BookOpen size={13} /> {t('agentGuide')}</a>
          <button className="ghost tiny" aria-label={t('uxClose')} onClick={onClose}><X size={14} /></button>
        </div>
        <div className="row gap-s wrap">
          <div className="segmented">
            <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>{t('agentPluginList')}</button>
            <button className={view === 'resolved' ? 'on' : ''} onClick={() => setView('resolved')}>{t('agentPluginInForce')}</button>
          </div>
          <span className="grow" />
          {canProject && (
            <div className="segmented import-target" title={t('agentPluginTo')}>
              <button className={target === 'mine' ? 'on' : ''} onClick={() => setTarget('mine')}>{t('agentPluginMine')}</button>
              <button className={target === 'project' ? 'on' : ''} onClick={() => setTarget('project')}>{t('agentPluginProject')}</button>
            </div>
          )}
          <button className="primary small" onClick={() => input.current.click()}><Upload size={13} /> {t('agentPluginImport')}</button>
          <input ref={input} type="file" accept=".zip,.md" hidden onChange={event => { const [file] = event.target.files; event.target.value = ''; if (file) bring(file) }} />
        </div>
        {error && <div className="error-box small">{error}</div>}
        {view === 'list' && (
          <div className="plugin-list">
            {groups.map(([key, label, plugins, changeable]) => (
              <div key={key} className="plugin-group">
                <div className="section-label">{label}</div>
                {plugins.map(plugin => (
                  <div key={plugin.id} className={`plugin-row ${plugin.enabled ? '' : 'off'}`}>
                    <div className="row gap-s">
                      <button className="ghost tiny" onClick={() => unfold(plugin)}>{open?.id === plugin.id ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button>
                      {changeable && <input type="checkbox" title={t('agentPluginEnabled')} checked={plugin.enabled} onChange={event => toggle(plugin, event.target.checked)} />}
                      <span className="strong">{plugin.name}</span>
                      <span className="muted small">{plugin.version}</span>
                      <span className="muted small grow">{counts(plugin, t)}</span>
                      <button className="ghost tiny" title={t('agentPluginDownload')} onClick={() => download(plugin)}><Download size={13} /></button>
                      {changeable && <button className="ghost tiny danger" title={t('delete')} onClick={async () => { await del(`/api/sdk/plugins/${plugin.id}`); setOpen(null); load() }}><Trash2 size={13} /></button>}
                    </div>
                    {open?.id === plugin.id && (
                      <div className="plugin-pages">
                        {open.plugin.rulesText && pageRow('rules', 'rules.md', '', open.plugin.rulesText)}
                        {open.plugin.playbooks.map(entry => pageRow(`p:${entry.name}`, entry.name, entry.disabled ? t('agentPluginOff') : entry.when, entry.body, plugin.playbooks.find(item => item.name === entry.name)?.replaces ? t('agentPluginReplaces') : null))}
                        {open.plugin.venues?.map(entry => pageRow(`v:${entry.key}`, `${t('agentPluginVenue')} ${entry.key}`, entry.disabled ? t('agentPluginOff') : `${entry.name} · ${entry.rating}`, entry.notes, plugin.venues.find(item => item.key === entry.key)?.replaces ? t('agentPluginReplaces') : null))}
                        {open.plugin.reviewers?.map(entry => pageRow(`r:${entry.seat}`, `${t('agentPluginReviewer')} ${entry.seat}`, entry.en, entry.brief))}
                      </div>
                    )}
                  </div>
                ))}
                {!plugins.length && <div className="muted small plugin-empty">—</div>}
              </div>
            ))}
          </div>
        )}
        {view === 'resolved' && resolved && (
          <div className="plugin-list resolved">
            <div className="section-label">{t('agentPluginPlaybooks')}</div>
            {resolved.playbooks.map(entry => <div key={entry.name} className="resolved-row"><span className="strong">{entry.name}</span><span className={`role-pill ${entry.layer === 'official' ? '' : 'accent'}`}>{from(entry)}</span><span className="muted small">{entry.when}</span></div>)}
            <div className="section-label">{t('agentPluginVenuesTitle')}</div>
            {resolved.venues.map(entry => <div key={entry.key} className="resolved-row"><span className="strong">{entry.name}</span><span className={`role-pill ${entry.layer === 'official' ? '' : 'accent'}`}>{from(entry)}</span></div>)}
            <div className="section-label">{t('agentPluginReviewersTitle')}</div>
            {resolved.reviewers.map(entry => <div key={entry.seat} className="resolved-row"><span className="strong">{entry.seat}</span><span className="small">{entry.name}</span><span className={`role-pill ${entry.layer === 'official' ? '' : 'accent'}`}>{from(entry)}</span></div>)}
            {resolved.rules.length > 1 && <div className="section-label">{t('agentPluginRulesTitle')}</div>}
            {resolved.rules.slice(1).map((rule, index) => <div key={index} className="resolved-row"><span className="role-pill accent">{from(rule)}</span><span className="small">{rule.text.split('\n')[0]}</span></div>)}
            {resolved.removed.map(entry => <div key={`${entry.kind}:${entry.name}`} className="resolved-row off"><span className="strong">{entry.name}</span><span className="role-pill">{t('agentPluginOff')} · {entry.plugin}</span></div>)}
          </div>
        )}
      </div>
    </Modal>
  )
}
