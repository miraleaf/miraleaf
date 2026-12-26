import { useEffect, useState } from 'react'
import { Bot, Copy, Check, FileDown, Save } from 'lucide-react'
import { get, post, put } from '../../api.js'
import { useI18n } from '../../i18n.js'

/**
 * The project's record of AI use (lib/aiuse.mjs): which agents did what and
 * how much of it was accepted; the AI-use statement drafted from it in the
 * form a venue, the Chinese guideline, a Chinese journal or a graduate thesis
 * asks for; what the record cannot know and the authors add for the thesis
 * statement (each tool's official address and settings, AI use elsewhere);
 * and the record as a page to keep — as it is, with what a thesis carries, or
 * with what a venue asks for. The notes under the draft are for the authors.
 */
export function AiUseCard({ projectId, refreshKey, canEdit = true }) {
  const { t, lang } = useI18n()
  const [summary, setSummary] = useState(null)
  const [style, setStyle] = useState(lang === 'zh' ? 'guide' : 'venue')
  const [draft, setDraft] = useState(null)
  const [copied, setCopied] = useState(false)
  const [added, setAdded] = useState(null)
  const [receipt, setReceipt] = useState('')
  async function importFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      const result = await post(`/api/projects/${projectId}/ai-use/import`, data)
      setReceipt(lang === 'zh' ? `已导入 ${result.inserted} 条，跳过重复 ${result.skipped} 条` : `Imported ${result.inserted}, skipped ${result.skipped} duplicates`)
      setSummary(await get(`/api/projects/${projectId}/ai-use`))
    } catch (error) {
      setReceipt(error instanceof SyntaxError ? t('aiUseInvalid') : error.message)
    }
  }
  const [saved, setSaved] = useState(0)
  useEffect(() => { get(`/api/projects/${projectId}/ai-use`).then(setSummary).catch(() => setSummary(null)) }, [projectId, refreshKey])
  useEffect(() => {
    if (!summary?.events) return
    // The draft keeps the style it was made in: what is shown is always that style's text.
    get(`/api/projects/${projectId}/ai-use/statement?style=${style}&language=${lang === 'zh' ? 'zh' : 'en'}`).then(answer => setDraft({ ...answer, style })).catch(() => setDraft(null))
  }, [projectId, style, lang, summary, saved])
  useEffect(() => {
    if (style !== 'thesis' || !summary?.events) return
    get(`/api/projects/${projectId}/ai-use/disclosure`).then(setAdded).catch(() => setAdded(null))
  }, [projectId, style, summary])
  if (!summary) return null
  const any = summary.events > 0 || summary.conversation?.answered > 0 || summary.conversation?.asked > 0 || summary.conversation?.called > 0
  async function copy() {
    await navigator.clipboard?.writeText(draft?.text ?? '')
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  async function save() {
    const next = await put(`/api/projects/${projectId}/ai-use/disclosure`, { elsewhere: added.elsewhere, tools: Object.fromEntries(added.tools.map(tool => [tool.key, { url: tool.url, params: tool.params }])) })
    setAdded(next)
    setSaved(count => count + 1)
  }
  const setTool = (key, name, value) => setAdded(current => ({ ...current, tools: current.tools.map(tool => tool.key === key ? { ...tool, [name]: value } : tool) }))
  const page = kind => `/api/projects/${projectId}/ai-use/record?format=html&kind=${kind}&language=${lang === 'zh' ? 'zh' : 'en'}`
  return (
    <section className="ai-use" data-section="ai-use">
      <div className="export-kind"><Bot size={13} /><span className="strong">{t('aiUse')}</span></div>
      {canEdit && <details className="small">
        <summary>{t('aiUseImport')}</summary>
        <p>{t('aiUseHook')}</p>
        <code style={{ overflowWrap: 'anywhere' }}>node /path/miraleaf.mjs ai-hook --agent codex --project {projectId} --dir /path/paper</code>
        <p>{t('aiUseFormat')}</p>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify({ messages: [{ event_id: 'p1', client: 'Codex', role: 'user', text: '…' }, { event_id: 'a1', client: 'Codex', role: 'assistant', text: '…' }] }, null, 2)}</pre>
        <label>{t('aiUseUpload')} <input type="file" accept=".json,application/json" onChange={importFile} /></label>
        <p role="status">{receipt}</p>
      </details>}
      {!any ? <p className="small muted">{t('aiUseNone')}</p> : (
        <>
          {summary.events > 0 && (
            <>
              <ul className="ai-use-agents">
                {summary.agents.map(agent => (
                  <li key={agent.key} title={`${agent.first?.slice(0, 10)} – ${agent.last?.slice(0, 10)}`}>
                    <b>{agent.label}</b> · {agent.accepted} {t('aiUseAccepted')} ({agent.acceptedWords} {t('aiUseWords')}) · {agent.rejected} {t('aiUseRejected')} · {agent.comments} {t('aiUseComments')}
                  </li>
                ))}
              </ul>
              <div className="row gap">
                <div className="segmented small">
                  {['venue', 'guide', 'journal', 'thesis'].map(name => <button key={name} data-style={name} className={style === name ? 'on' : ''} onClick={() => setStyle(name)}>{t(`aiUseStyle_${name}`)}</button>)}
                </div>
                <span className="grow" />
                <button className="tiny" disabled={!draft?.text} onClick={copy}>{copied ? <Check size={12} /> : <Copy size={12} />}{copied ? t('aiUseCopied') : t('aiUseCopy')}</button>
              </div>
              {draft?.text && <div className="ai-use-draft" data-draft={draft.style}>{draft.text}</div>}
              {draft?.notes?.map((note, index) => <p key={index} className="small muted">{note}</p>)}
              {style === 'thesis' && added && canEdit && (
                <div className="ai-use-added" data-section="ai-use-added">
                  {added.tools.map(tool => (
                    <div key={tool.key} className="ai-use-tool">
                      <span className="small strong">{tool.label}</span>
                      <input className="small" placeholder={t('aiUseUrl')} value={tool.url} onChange={event => setTool(tool.key, 'url', event.target.value)} />
                      <input className="small" placeholder={t('aiUseParams')} value={tool.params} onChange={event => setTool(tool.key, 'params', event.target.value)} />
                    </div>
                  ))}
                  <textarea className="small" rows={2} placeholder={t('aiUseElsewhere')} value={added.elsewhere} onChange={event => setAdded(current => ({ ...current, elsewhere: event.target.value }))} />
                  <button className="tiny" onClick={save}><Save size={12} />{t('aiUseSave')}</button>
                </div>
              )}
            </>
          )}
          <div className="row gap ai-use-pages">
            <a className="button tiny" href={`/api/projects/${projectId}/ai-use/record?format=json`} download="ai-use.json"><FileDown size={12} />JSON</a>
            <a className="button tiny" data-page="record" href={page('record')} download><FileDown size={12} />{t('aiUsePage_record')}</a>
            <a className="button tiny" data-page="thesis" href={page('thesis')} download><FileDown size={12} />{t('aiUsePage_thesis')}</a>
            <a className="button tiny" data-page="dossier" href={page('dossier')} download><FileDown size={12} />{t('aiUsePage_dossier')}</a>
          </div>
        </>
      )}
    </section>
  )
}
