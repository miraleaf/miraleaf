import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'
import { agentsHelp } from '../help/agents.js'

/** Text with `code spans`. */
const rich = text => String(text).split(/(`[^`]+`)/g).map((part, index) => part.startsWith('`') ? <code key={index}>{part.slice(1, -1)}</code> : part)

/** /help/agents: how to work on a project with an agent of one's own. Readable signed out. */
export function Help({ config, signedIn }) {
  const { t, lang, setLang } = useI18n()
  const [copied, setCopied] = useState(-1)
  const text = agentsHelp[lang === 'zh' ? 'zh' : 'en']
  const links = [[t('agentWebsite'), config.links?.website], ['Discord', config.links?.discord]].filter(([, url]) => url)
  return (
    <div className="page">
      <header className="topbar">
        <a className="brand-row" href="/" onClick={event => { event.preventDefault(); navigate('/') }}>
          <span className="brand-mark" /><span className="brand-name serif">{config.siteName}</span>
        </a>
        <div className="grow" />
        {!signedIn && <button className="ghost small" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>{t('language')}</button>}
      </header>
      <main className="help-page">
        <h1 className="serif">{text.title}</h1>
        {text.lead.map((paragraph, index) => <p key={index}>{rich(paragraph)}</p>)}

        <h2>{text.connect.title}</h2>
        <ol>{text.connect.steps.map((step, index) => <li key={index}>{rich(step)}</li>)}</ol>
        <p>{rich(text.connect.pdfs)}</p>

        <h2>{text.asks.title}</h2>
        <p className="small">{rich(text.asks.note)}</p>
        <div className="help-asks">
          {text.asks.items.map(([what, say], index) => (
            <div key={index} className="help-ask">
              <span className="what">{what}</span>
              <span className="say">{say}</span>
              <button className="ghost tiny" title={t('copy')} onClick={() => { navigator.clipboard?.writeText(say); setCopied(index) }}>{copied === index ? <Check size={13} /> : <Copy size={13} />}</button>
            </div>
          ))}
        </div>

        <h2 id="plugins">{text.plugins.title}</h2>
        {text.plugins.lead.map((paragraph, index) => <p key={index}>{rich(paragraph)}</p>)}
        <ol>{text.plugins.steps.map((step, index) => <li key={index}>{rich(step)}</li>)}</ol>
        <ul>{text.plugins.notes.map((note, index) => <li key={index}>{rich(note)}</li>)}</ul>

        <h2>{text.results.title}</h2>
        <ul>{text.results.items.map((item, index) => <li key={index}>{rich(item)}</li>)}</ul>

        <h2>{text.limits.title}</h2>
        <ul>{text.limits.items.map((item, index) => <li key={index}>{rich(item)}</li>)}</ul>

        <h2>{text.trouble.title}</h2>
        <ul>{text.trouble.items.map(([problem, fix], index) => <li key={index}><strong>{rich(problem)}</strong> — {rich(fix)}</li>)}</ul>

        {links.length > 0 && (
          <>
            <h2>{t('agentCommunity')}</h2>
            <div className="help-links">{links.map(([label, url]) => <a key={label} href={url} target="_blank" rel="noreferrer">{label}</a>)}</div>
          </>
        )}
      </main>
    </div>
  )
}
