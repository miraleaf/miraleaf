import {
  ArrowLeft, BookOpen, Bot, Check, ChevronDown, ChevronLeft, ChevronRight, Clock3, Copy, FileText,
  Folder, Highlighter, List, LockKeyhole, MessagesSquare, NotebookPen, PanelLeft, Plug, Search, Send,
  Sparkles, Tag, Users, Waypoints, X,
} from 'lucide-react'
import { abstract, authors, papers, PressureMaps } from './tactile-demo.jsx'
import './library-stage.css'

const records = [
  [papers[0], authors, '2026', 'slip'],
  [papers[1], 'E. Ren, P. Vale', '2026', 'grasping'],
  [papers[2], 'T. Sato, D. Luo', '2026', 'sensors'],
  ['Slip and Stability in Robotic Grasping', 'M. Rao, K. Hale', '2025', 'slip'],
]
const citeKey = 'vale2026slip'
const bibFile = 'references.bib'

function LibraryList({ at, s, text, t }) {
  const { library: words, research } = text
  const visible = records.filter(([title, byline, year, tags]) =>
    [title, byline, year, tags, words.tags[tags]].some(field => field.toLowerCase().includes(s.query.toLowerCase())))
  return (
    <>
      <aside className="lp-collection-rail">
        <span><BookOpen />{t('libPersonal')}</span>
        <span className="on"><Users />{research.team}<small>{records.length}</small></span>
        <hr />
        <span><Clock3 />{t('libFilterRecent')}</span>
        <span><FileText />{t('libFilterPreprint')}</span>
        <span><Tag />{t('libFilterUntagged')}</span>
        <hr />
        {Object.entries(words.tags).map(([key, label]) => <span key={key}><Tag />{label}</span>)}
      </aside>
      <div className="lp-collection-main">
        <header className="lp-collection-heading">
          <PanelLeft size={18} />
          <h3>{research.team}</h3>
          <span className="lp-collection-share"><Users size={15} />{t('share')}</span>
        </header>
        <div className="lp-collection-toolbar">
          <span data-t="library-search" className="lp-collection-search"><Search size={17} />
            <span>{s.query || t('libSearch')}</span>
          </span>
          <span className="lp-collection-view on"><List size={16} />{t('list')}</span>
          <span className="lp-collection-view lp-map-toggle"><Waypoints size={16} />{t('libPaperMap')}</span>
        </div>
        <div className="lp-collection-filter">
          {s.selected > 0 ? <>
            <span>{t('libSelected').replace('{n}', s.selected)}</span>
            <span className="lp-collection-button" data-t="library-ask"><MessagesSquare size={15} />{t('libAgentTitle')}</span>
          </> : <><b>{t('libFilterAll')}</b><span>{t('libFilterPreprint')}</span></>}
        </div>
        <table className="lp-collection-table">
          <thead><tr><th><span className="lp-collection-checkbox" /></th><th>{t('titleLabel')}</th><th>{t('libDate')}</th></tr></thead>
          <tbody>
            {visible.map(([title, byline, year, tags], index) => {
              const checked = index < s.selected
              const open = index === 0 && at !== 'compare' && s.detail
              return <tr key={title} className={checked || open ? 'on' : ''}>
                <td><span className="lp-collection-checkbox" data-t={'library-select-' + index} data-checked={checked}>{checked && <Check size={15} />}</span></td>
                <td><strong data-t={index === 0 ? 'library-title' : undefined}>{title}</strong>
                  <small>{byline} <span>· arXiv</span></small>
                  <span className="lp-collection-tag">{words.tags[tags]}</span>
                </td>
                <td>{year}</td>
              </tr>
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}

function PaperDetail({ at, s, text, t }) {
  const draft = text.research.draft
  return (
    <aside className="lp-collection-panel lp-collection-detail">
      <header><span>{t('libFilterPreprint')}</span><span className="lp-collection-button"><BookOpen size={16} />{t('libRead')}</span></header>
      <h3>{papers[0]}</h3>
      <p className="lp-collection-byline">{authors} · arXiv · 2026</p>
      {at === 'organize' ? <>
        <span className="lp-collection-tag">{text.library.tags.slip}</span>
        <h4>{t('libAbstract')}</h4>
        <p>{abstract}</p>
      </> : <>
        <h4>{t('refs')}</h4>
        <div className="lp-collection-bib">
          <span><Copy size={14} /><code>{citeKey}</code></span>
          <pre>{'@article{' + citeKey + ',\n  title = {' + papers[0] + '},\n  author = {Vale, J. and Lin, N.},\n  year = {2026}\n}'}</pre>
          <div className="lp-library-project-picker">
            <span className="lp-collection-button" data-t="library-add-project">{t('libToProject')}<ChevronDown size={16} /></span>
            {s.choosing && <div className="lp-library-project">
              <small>{t('libChooseProject')}</small>
              <span data-t="library-project"><Folder size={15} />{draft}</span>
            </div>}
          </div>
        </div>
        {s.added && <div className="lp-library-added" data-t="library-added">
          <Check size={18} />
          <div>{t('libAddedTo').replace('{project}', draft).replace('{file}', bibFile)}<code>{'\\cite{' + citeKey + '}'}</code></div>
        </div>}
      </>}
    </aside>
  )
}

function Composer({ id, question, placeholder, t }) {
  return <div className="lp-library-compose">
    <span data-t={id + '-question'}>{question || placeholder}{question && <i className="lp-caret you" />}</span>
    <span className="lp-collection-button primary" data-t={id + '-send'} title={t('send')}><Send size={16} /></span>
  </div>
}

function LibraryAgent({ s, text, t }) {
  const words = text.library
  return (
    <aside className="lp-collection-panel lp-collection-agent">
      <header><MessagesSquare size={18} /><strong>{t('libAgentTitle')}</strong><span><Plug size={15} />{t('connectAgent')}</span><X size={17} /></header>
      <section className="lp-library-sources">
        <strong>{t('libAgentSelection')} · {s.selected}</strong>
        <ol>{papers.slice(0, s.selected).map((title, index) => <li key={title}><b>{index + 1}</b>{title}</li>)}</ol>
      </section>
      <div className="lp-library-turn">
        {s.answered ? <>
          <p className="lp-library-message">{s.question}</p>
          <div className="lp-library-answer">
            <strong><Bot size={17} />Codex</strong>
            <ol>{words.compareAnswers.map(([answer, source], index) => <li key={source}>
              <span className="lp-library-ref">[{index + 1}] {source}</span> {answer}
            </li>)}</ol>
            <p>{words.compareConclusion}</p>
          </div>
        </> : <p className="lp-library-empty"><Bot size={24} />{t('libAgentEmpty')}</p>}
      </div>
      <div className="lp-library-compose-meta"><span className="lp-library-online" />Codex <span>MCP</span><LockKeyhole size={13} />{t('libAgentPrivate')}</div>
      <Composer id="compare" question={s.answered ? '' : s.question} placeholder={t('libAgentInput')} t={t} />
    </aside>
  )
}

function LibraryReader({ s, text, t }) {
  const words = text.library
  return (
    <>
      <header className="lp-bar lp-library-reader-bar">
        <span><ArrowLeft size={18} />{t('library')}</span>
        <strong>{papers[0]}</strong>
        <span><ChevronLeft size={17} />{s.evidence ? 2 : 1} / 8<ChevronRight size={17} /></span>
        <span>100%</span><Highlighter size={17} /><span className="lp-library-example">{text.research.example}</span>
      </header>
      <div className="lp-library-reader">
        <div className="lp-library-desk">
          <article className="lp-library-sheet" data-page={s.evidence ? 2 : 1}>
            {s.evidence ? <>
              <h3>2. Contact changes before sliding</h3>
              <p>Pressure maps show the center of contact moving toward the trailing edge before the whole contact patch starts to slide.</p>
              <figure data-t="library-evidence">
                <PressureMaps />
                <figcaption><b>Fig. 1.</b> Fingertip pressure before and during the onset of slip.</figcaption>
              </figure>
              <p>In this trial the shift first appears at t₁. The contact patch slides at t₂.</p>
            </> : <>
              <h3>{papers[0]}</h3>
              <p className="lp-library-paper-authors">{authors}</p>
              <h4>Abstract</h4><p>{abstract}</p>
              <h4>1. Introduction</h4>
              <p>When a robot adjusts its grip, it needs to distinguish small shifts in contact from the motion of the whole object. We record pressure maps at the fingertip to follow each change.</p>
            </>}
            <small className="lp-library-page-num">{s.evidence ? 2 : 1}</small>
          </article>
        </div>
        <aside className="lp-collection-panel lp-library-reader-panel">
          <header className="lp-library-reader-tabs">
            <span className="on"><Bot size={16} />{t('libAskTab')}</span>
            <span><NotebookPen size={15} />{t('libNotesTab')}</span>
            <span><Sparkles size={15} />{t('libFacetsTab')}</span>
          </header>
          <div className="lp-library-turn">
            {s.answered ? <>
              <p className="lp-library-message">{s.question}</p>
              <div className="lp-library-answer">
                <p>{words.readAnswer}</p>
                <span className="lp-library-ref" data-t="reader-citation" data-open={s.evidence}><FileText size={14} />{words.figure}</span>
              </div>
            </> : <p className="lp-library-empty"><BookOpen size={24} />{words.readHint}</p>}
          </div>
          <Composer id="reader" question={s.answered ? '' : s.question} placeholder={words.readHint} t={t} />
        </aside>
      </div>
    </>
  )
}

export function LibraryStage({ at, s, text, t, toolbar }) {
  if (at === 'read') return <LibraryReader s={s} text={text} t={t} />
  return <>
    {toolbar}
    <div className={'lp-collection' + (s.detail ? ' with-panel' : '')}>
      <LibraryList at={at} s={s} text={text} t={t} />
      {s.detail && (at === 'compare'
        ? <LibraryAgent s={s} text={text} t={t} />
        : <PaperDetail at={at} s={s} text={text} t={t} />)}
    </div>
  </>
}
