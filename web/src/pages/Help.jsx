import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, BookOpen, Check, ChevronDown, CircleHelp, Copy, FileCheck2, Globe, KeyRound, List, MessageSquareText, Plug, Puzzle, Search, ShieldCheck } from 'lucide-react'
import { useI18n } from '../i18n.js'
import { downloadLink, localizedPath, privacyLink } from '@shared/public-pages.js'
import { agentsHelp } from '../help/agents.js'
import './guide.css'

const rich = text => String(text).split(/(`[^`]+`)/g).map((part, index) => part.startsWith('`') ? <code key={index}>{part.slice(1, -1)}</code> : part)
const chapters = ['overview', 'setup', 'prompts', 'results', 'limits', 'plugins', 'trouble']
const chapterIcons = [BookOpen, Plug, MessageSquareText, FileCheck2, ShieldCheck, Puzzle, CircleHelp]
const labels = {
  en: {
    title: 'MCP guide', download: 'Download', start: 'Try Miraleaf', page: 'On this page',
    chapters: ['Overview', 'Connect an agent', 'Example prompts', 'Results', 'Permissions', 'Plugins', 'Troubleshooting'],
    remote: 'Claude connector', token: 'Project token', endpoint: 'MCP server URL', copied: 'Copied',
    failed: 'Select and copy the text manually.', search: 'Search prompts', empty: 'No matching prompts. Try a different word.',
  },
  zh: {
    title: 'MCP 指南', download: '下载', start: '试用 Miraleaf', page: '本页目录',
    chapters: ['概览', '接入助手', '示例提示词', '查看结果', '权限范围', '插件', '常见问题'],
    remote: 'Claude 连接器', token: '项目令牌', endpoint: 'MCP 服务器地址', copied: '已复制',
    failed: '请选中文字手动复制。', search: '搜索提示词', empty: '没有匹配的提示词，换个关键词试试。',
  },
}

function CopyButton({ value, label, ui, compact }) {
  const [status, setStatus] = useState('')
  useEffect(() => {
    if (!status) return
    const timer = setTimeout(() => setStatus(''), 2400)
    return () => clearTimeout(timer)
  }, [status])
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setStatus('copied')
    } catch {
      setStatus('failed')
    }
  }
  return (
    <button type="button" className="guide-copy" aria-label={label} title={label} onClick={copy}>
      {status === 'copied' ? <Check size={16} /> : <Copy size={16} />}
      <span role="status">{status ? ui[status] : !compact && label}</span>
    </button>
  )
}

function Steps({ items }) {
  return <ol className="guide-steps">{items.map(item => <li key={item}>{rich(item)}</li>)}</ol>
}

function Prompts({ text, ui, copy }) {
  const [query, setQuery] = useState('')
  const items = text.items.filter(pair => pair.join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <section id="prompts">
      <h2>{text.title}</h2>
      <p>{rich(text.note)}</p>
      <label className="guide-search">
        <Search size={17} /><input type="search" placeholder={ui.search} aria-label={ui.search} value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      <div className="help-asks">
        {items.map(([what, say]) => (
          <div key={what} className="help-ask">
            <span className="what">{what}</span>
            <span className="say">{say}</span>
            <CopyButton value={say} label={copy + ' · ' + what} ui={ui} compact />
          </div>
        ))}
        {!items.length && <p role="status">{ui.empty}</p>}
      </div>
    </section>
  )
}

// Keep the two setup links shareable, including the original Claude bookmark.
function useGuideNavigation() {
  const [token, setToken] = useState(null)
  const [active, setActive] = useState(chapters[0])
  useEffect(() => {
    const sections = chapters.map(id => document.getElementById(id))
    function syncLink() {
      const id = location.hash.slice(1)
      const setup = id === 'project-token' || id === 'claude-connector'
      setToken(current => setup ? id === 'project-token' : (current ?? false))
      if ((setup || chapters.includes(id)) && !document.getElementById(id)?.matches(':target')) {
        document.getElementById(setup ? 'setup' : id).scrollIntoView()
      }
    }
    function track() {
      const visible = sections.filter(section => section.getBoundingClientRect().top <= 140)
      const bottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2
      setActive(bottom ? chapters.at(-1) : visible.at(-1)?.id || chapters[0])
    }
    syncLink()
    track()
    window.addEventListener('hashchange', syncLink)
    window.addEventListener('scroll', track, { passive: true })
    return () => {
      window.removeEventListener('hashchange', syncLink)
      window.removeEventListener('scroll', track)
    }
  }, [])
  function choose(next) {
    setToken(next)
    const hash = next ? '#project-token' : '#claude-connector'
    if (location.hash !== hash) history.pushState(history.state, '', hash)
  }
  return { active, token, choose }
}

export function Help({ config, signedIn, origin = location.origin }) {
  const { t, lang, setLang } = useI18n()
  const ui = labels[lang]
  const text = agentsHelp[lang]
  const { active, token, choose } = useGuideNavigation()
  const menu = useRef(null)
  const links = [[t('agentWebsite'), config.links?.website], ['Discord', config.links?.discord]].filter(([, url]) => url)
  const [server, setServer] = useState(origin)
  useEffect(() => { setServer(location.origin) }, [])
  const endpoint = new URL('/api/sdk/mcp', server).href
  const download = downloadLink(config.desktopDownload, lang)
  const privacy = config.links?.privacy
  const toc = <nav aria-label={ui.page}>{chapters.map((id, index) => {
    const Icon = chapterIcons[index]
    return <a key={id} href={'#' + id} aria-current={active === id ? 'location' : undefined} onClick={() => { menu.current.open = false }}>
      <Icon size={16} />{ui.chapters[index]}
    </a>
  })}</nav>
  return (
    <div className="guide">
      <header className="lp-nav">
        <a className="brand-row" href={localizedPath('/', lang)}>
          <span className="brand-mark" /><span className="brand-name serif">{config.siteName}</span>
        </a>
        <div className="lp-nav-end">
          {download && <a className="button ghost small" href={download}>{ui.download}</a>}
          {!signedIn && <button className="ghost small" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}><Globe size={15} />{t('language')}</button>}
          {!signedIn && <a className="button lp-cta small" href={localizedPath('/demo', lang)}>{ui.start}</a>}
        </div>
      </header>
      <details className="guide-mobile" ref={menu}>
        <summary><List size={16} />{ui.page}<ChevronDown size={16} /></summary>
        {toc}
      </details>
      <div className="guide-grid">
        <aside><strong>{ui.page}</strong>{toc}</aside>
        <main>
          <section id="overview">
            <div className="guide-label"><BookOpen size={16} />{ui.title}</div>
            <h1 className="serif">{text.title}</h1>
            <p>{text.lead.join(' ')}</p>
          </section>
          <section id="setup" data-bookmark={token == null ? '' : undefined}>
            <h2>{ui.chapters[1]}</h2>
            <div className="guide-options" role="group" aria-label={ui.chapters[1]}>
              <button aria-pressed={token === false} onClick={() => choose(false)}><Plug size={16} />{ui.remote}</button>
              <button aria-pressed={token} onClick={() => choose(true)}><KeyRound size={16} />{ui.token}</button>
            </div>
            {token !== false && <div id="project-token" aria-label={text.connect.title}>
              <Steps items={text.connect.steps} />
              <p className="guide-note">{rich(text.connect.pdfs)}</p>
            </div>}
            {token !== true && <div id="claude-connector" aria-label={text.remote.title}>
              <div className="guide-endpoint">
                <strong>{ui.endpoint}</strong>
                <CopyButton label={t('copy')} value={endpoint} ui={ui} />
                <code>{endpoint}</code>
              </div>
              <Steps items={text.remote.steps} />
              <p className="guide-note">{text.remote.scope} {privacy && <a href={privacyLink(privacy, lang)}>{text.remote.privacy}</a>}</p>
            </div>}
          </section>
          <Prompts key={lang} text={text.asks} ui={ui} copy={t('copy')} />
          {['results', 'limits'].map(id => <section key={id} id={id}>
            <h2>{text[id].title}</h2>
            <ul>{text[id].items.map(item => <li key={item}>{rich(item)}</li>)}</ul>
          </section>)}
          <section id="plugins">
            <h2>{text.plugins.title}</h2>
            {text.plugins.lead.map(item => <p key={item}>{rich(item)}</p>)}
            <Steps items={text.plugins.steps} />
            <ul>{text.plugins.notes.map(item => <li key={item}>{rich(item)}</li>)}</ul>
          </section>
          <section id="trouble">
            <h2>{text.trouble.title}</h2>
            {text.trouble.items.map(([problem, fix]) => <details key={problem}>
              <summary><span>{rich(problem)}</span><ChevronDown size={18} /></summary>
              <p>{rich(fix)}</p>
            </details>)}
          </section>
          {links.length > 0 && <footer>
            <strong>{t('agentCommunity')}</strong>
            {links.map(([label, url]) => <a key={label} href={url} target="_blank" rel="noreferrer">{label}<ArrowUpRight size={14} /></a>)}
          </footer>}
        </main>
      </div>
    </div>
  )
}
