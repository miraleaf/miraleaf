import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { parseDocument, parseInline, parseTabular } from '@shared/texdoc.js'
import katex from 'katex'
import { ArrowRight, Check, Code2, Download, FileText, Link2, RotateCcw } from 'lucide-react'
import { localizedPath } from '@shared/public-pages.js'
import { diffLines } from '@shared/paper-collab.js'
import { LanguageSwitch } from '../components/LanguageSwitch.jsx'
import { useI18n } from '../i18n.js'
import { navigate } from '../navigation.js'
import { copy } from '../landing/copy.js'
import sample from '../landing/planes.tex?raw'
import '../demo.css'

const main = 'planes.tex'

export function SourceLink({ config }) {
  const { t } = useI18n()
  return <a className="button lp-quiet" href={config.source} target="_blank" rel="noreferrer">
    <Code2 size={16} />{config.source.startsWith('https://github.com/') ? 'GitHub' : t('sourceCode')}
  </a>
}

// Stay on the last line typed, even on a small screen. Scrolling the source must never move the paper or its caret.
function Source({ source }) {
  const pane = useRef(null)
  const previous = useRef(sample)
  useEffect(() => {
    const before = previous.current
    previous.current = source
    const lines = pane.current.children
    if (source === sample) { pane.current.scrollTop = 0; return }
    let i = 0
    while (i < source.length && source[i] === before[i]) i++
    const line = lines[source.slice(0, i).split('\n').length - 1]
    if (line) pane.current.scrollTop = line.offsetTop - pane.current.clientHeight / 2
  }, [source])
  const lines = diffLines(sample, source).filter(line => line.kind !== 'del')
  return (
    <pre ref={pane} className="try-source" tabIndex={0}>{lines.map(({ text, kind }, i) =>
      <span className={kind} key={i}>{text.split(/(\\[a-zA-Z]+[*]?|\\\\|&)/).map((part, j) =>
        j % 2 ? <b key={j}>{part}</b> : part
      )}{i < lines.length - 1 ? '\n' : ''}</span>
    )}</pre>
  )
}

// 试写页首帧复用同一份示例的段落、表格和公式。排版引擎就绪后接替静态纸页。
function SamplePaper() {
  const { blocks } = parseDocument({ [main]: sample }, main)
  return <div className="try-sample" lang="en" aria-hidden="true">
    <div>{blocks.map((block, i) => {
      if (block.type === 'heading') {
        const Heading = block.level === 'section' ? 'h2' : 'h3'
        return <Heading key={i}>{block.text.source}</Heading>
      }
      if (block.type === 'table') return <figure key={i}>
        <table><tbody>{parseTabular(block.source).rows.map(({ cells }, row) =>
          <tr key={row}>{cells.map((cell, col) => <td key={col}>{cell.source}</td>)}</tr>)}</tbody></table>
        <figcaption>Table {block.number}: {block.caption.source}</figcaption>
      </figure>
      if (block.type === 'para') return <p key={i}>{parseInline(block.source).map((part, j) => part.t === 'math'
        ? <span key={j} dangerouslySetInnerHTML={{ __html: katex.renderToString(part.tex, { output: 'html' }) }} />
        : part.v)}</p>
      return null
    })}</div>
  </div>
}

export function Demo({ config, signedIn, draft, createVisual, createLive }) {
  const { t, lang } = useI18n()
  const text = copy[lang]
  const host = useRef(null)
  const live = useRef(null)
  const [source, setSource] = useState(() => draft.current ?? sample)
  const [revision, setRevision] = useState(0)
  const [status, setStatus] = useState('')
  const [shared, setShared] = useState('')
  const [preview, setPreview] = useState(!draft.current)
  const start = signedIn ? '/' : config.registration === 'open' ? '/signup' : '/login'
  const next = source === sample
    ? (signedIn ? t('projects') : start === '/login' ? text.signIn : text.start)
    : t(signedIn ? 'uxToProjects' : start === '/login' ? 'uxSignInSave' : 'uxSignUpSave')
  useEffect(() => {
    const site = config.siteName || 'Miraleaf'
    document.title = `${site} · ${text.demo}`
    return () => { document.title = site }
  }, [config.siteName, text.demo])

  useLayoutEffect(() => {
    const local = createLive({
      localFiles: { [main]: draft.current ?? sample },
      onLocalChange: (_, value) => { draft.current = value === sample ? null : value; setSource(value) },
    })
    live.current = local
    return () => local.destroy()
  }, [revision])
  useLayoutEffect(() => {
    const local = live.current
    let active = true
    const visual = createVisual({
      host: host.current, projectId: null, main, lang, canEdit: true, files: [{ path: main, type: 'text' }],
      live: local, onSaved: () => { if (active) visual.render(local.texts()) }, onStatus: setStatus,
    })
    visual.render(local.texts())
    setPreview(false)
    host.current.scrollTop = 0
    return () => { active = false; visual.destroy() }
  }, [revision, lang])

  function selectSampleCell() {
    const cell = [...host.current.querySelectorAll('td[contenteditable]')].find(td => td.textContent.trim() === '8.4')
    if (!cell) return
    cell.focus()
    // The Visual view positions the caret on focus. Select the value once that has happened.
    setTimeout(() => { if (document.activeElement === cell) getSelection().selectAllChildren(cell) }, 0)
  }

  function reset() {
    draft.current = null
    setSource(sample)
    setStatus('')
    setRevision(value => value + 1)
  }

  function download() {
    const url = URL.createObjectURL(new Blob([live.current.text(main)], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = main
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }

  async function share() {
    const url = new URL('/demo', location.origin)
    url.searchParams.set('lang', lang)
    try { await navigator.clipboard.writeText(url.href); setShared(t('copied')) }
    catch { setShared(url.href) }
  }

  return (
    <div className="try-page">
      <header>
        <a className="brand-row" href={localizedPath('/',lang)}><span className="brand-mark" /><span className="brand-name serif">Miraleaf</span></a>
        <SourceLink config={config} />
        <LanguageSwitch className="ghost" onSwitch={() => setShared('')} />
        <button className="primary" onClick={() => navigate(signedIn ? start : localizedPath(start, lang))}>{next}<ArrowRight size={15} /></button>
      </header>
      <main>
        <div className="try-heading">
          <h1 className="serif">{text.demoTitle}</h1>
          <p>{source === sample
            ? <>{text.demoHint[0]}<button onClick={selectSampleCell}>8.4</button>{text.demoHint[1]}</>
            : text.demoEdited}</p>
        </div>
        <div className="try-panes">
          <section className="try-editor">
            <div className="try-bar"><FileText size={16} />{t('visual')}
              <button className="ghost" onClick={reset}><RotateCcw size={14} />{text.resetDemo}</button>
            </div>
            <div className="visual-host" ref={host} lang="en" />
            {preview && <SamplePaper />}
          </section>
          <section className="try-code">
            <div className="try-bar"><Code2 size={16} />{main}<span>{text.liveSource}</span>
              <button className="ghost" onClick={download}><Download size={15} />{t('download')} .tex</button>
            </div>
            <Source source={source} />
          </section>
        </div>
        <footer>
          {status ? <span role="alert" className="danger">{status}</span> : text.demoNote}
          <button className="ghost" onClick={share}>{shared ? <Check size={14} /> : <Link2 size={14} />}{shared || text.shareDemo}</button>
        </footer>
      </main>
    </div>
  )
}
