import { useEffect, useState } from 'react'
import { Bot, Copy, Check } from 'lucide-react'
import { get } from '../../api.js'
import { useI18n } from '../../i18n.js'

/**
 * The project's record of AI use (lib/aiuse.mjs): which agents did what and
 * how much of it was accepted, and the AI-use statement drafted from it in the
 * form a venue, the Chinese guideline or a Chinese journal asks for. The notes
 * under the draft are for the authors: what the record cannot know.
 */
export function AiUseCard({ projectId, refreshKey }) {
  const { t, lang } = useI18n()
  const [summary, setSummary] = useState(null)
  const [style, setStyle] = useState(lang === 'zh' ? 'guide' : 'venue')
  const [draft, setDraft] = useState(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => { get(`/api/projects/${projectId}/ai-use`).then(setSummary).catch(() => setSummary(null)) }, [projectId, refreshKey])
  useEffect(() => {
    if (!summary?.events) return
    // The draft keeps the style it was made in: what is shown is always that style's text.
    get(`/api/projects/${projectId}/ai-use/statement?style=${style}&language=${lang === 'zh' ? 'zh' : 'en'}`).then(answer => setDraft({ ...answer, style })).catch(() => setDraft(null))
  }, [projectId, style, lang, summary])
  if (!summary) return null
  async function copy() {
    await navigator.clipboard?.writeText(draft?.text ?? '')
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <section className="ai-use" data-section="ai-use">
      <div className="export-kind"><Bot size={13} /><span className="strong">{t('aiUse')}</span></div>
      {!summary.events ? <p className="small muted">{t('aiUseNone')}</p> : (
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
              {['venue', 'guide', 'journal'].map(name => <button key={name} data-style={name} className={style === name ? 'on' : ''} onClick={() => setStyle(name)}>{t(`aiUseStyle_${name}`)}</button>)}
            </div>
            <span className="grow" />
            <button className="tiny" disabled={!draft?.text} onClick={copy}>{copied ? <Check size={12} /> : <Copy size={12} />}{copied ? t('aiUseCopied') : t('aiUseCopy')}</button>
          </div>
          {draft?.text && <div className="ai-use-draft" data-draft={draft.style}>{draft.text}</div>}
          {draft?.notes?.map((note, index) => <p key={index} className="small muted">{note}</p>)}
        </>
      )}
    </section>
  )
}
