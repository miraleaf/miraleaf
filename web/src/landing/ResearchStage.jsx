import { ArrowDownWideNarrow, ArrowLeft, BookmarkPlus, BookMarked, BookOpen, Bot, Check, ChevronDown, Clock3, ExternalLink, FileText, Mail, Plus, Quote, Rss, Search, Send, Star } from 'lucide-react'
import './research.css'

import { abstract, authors, papers, PressureMaps } from './tactile-demo.jsx'

function Plan({ s, words, t }) {
  return (
    <div className="lp-research-plan">
      {s.plan ? <>
        <div className="lp-research-message">{s.request}</div>
        <p className="lp-research-answer"><Bot size={16} />{t('subPlanBuilt')}</p>
        <section className="lp-research-plan-card">
          <header><span><Clock3 size={15} />{t('subPlan')}</span><small>{t('subLiteral')}</small></header>
          <h3>{words.topic}</h3>
          <dl>
            <dt>{t('subSchedule')}</dt><dd><strong>{words.weekly} · 09:00</strong></dd>
            <dt>{t('subSources')}</dt><dd className="lp-research-sources"><span>arXiv</span><span>OpenAlex</span></dd>
            <dt>{t('subNext')}</dt><dd>2026-12-18 · 09:00</dd>
          </dl>
          <footer>
            <small>{t(s.subscribed ? 'subBusy' : 'subConfirmNotice')}</small>
            <span className="lp-research-action" data-t="subscribe" data-done={!!s.subscribed}>
              {s.subscribed && <Check size={15} />}{s.subscribed ? words.subscribed : t('subConfirm')}
            </span>
          </footer>
        </section>
      </> : <header className="lp-research-invite">
        <span><Rss size={24} /></span>
        <h3>{t('subPlanTitle')}</h3>
        <p>{t('subPlanIntro')}</p>
      </header>}
      <div className="lp-research-compose">
        <span>{s.plan ? t('subReviseHint') : s.request || t('subOneLine')}{s.request && !s.plan && <i className="lp-caret you" />}</span>
        <span className="lp-research-action" data-t="adjust"><Send size={15} />{t(s.plan ? 'send' : 'subMakePlan')}</span>
      </div>
    </div>
  )
}

function Topics({ s, words, t }) {
  return (
    <div className="lp-research-topics">
      <strong>{words.topic}<ChevronDown size={14} /></strong>
      <span className="lp-research-search"><Search size={16} /><span>{t('subSearch')}</span></span>
      <span className="lp-research-filter"><ArrowDownWideNarrow size={17} /></span>
      <span className={`lp-research-filter${s.unreadOnly ? ' on' : ''}`} data-t="unread"><Mail size={17} /></span>
      <span className="lp-research-filter lp-research-extra"><Star size={17} /></span>
      <span className="lp-research-filter lp-research-extra"><BookOpen size={17} /></span>
      <span className="lp-research-action"><Plus size={15} />{t('subNew')}</span>
    </div>
  )
}

function SavePaper({ s, words, t }) {
  return (
    <span className="lp-research-save" data-t="save" data-done={!!s.saved} title={words.team}>
      {s.saved ? <Check size={16} /> : <BookmarkPlus size={16} />}{t(s.saved ? 'subInLibrary' : 'subSave')}
      {!s.saved && <ChevronDown size={14} />}
    </span>
  )
}

function Byline({ t, topic }) {
  return <p className="lp-research-byline"><b>{topic}</b><span>arXiv</span><span>{t('subFirst')} 2026-12-17</span></p>
}

function Brief({ s, words, t }) {
  return (
    <div className="lp-research-brief">
      <div className="lp-research-day">{words.brief}</div>
      <article className="lp-research-row">
        <figure className="lp-research-figure"><PressureMaps /></figure>
        <div>
          <Byline t={t} topic={words.topic} />
          <h3 data-t="brief-paper">{papers[0]}</h3>
          <p className="lp-research-reason"><strong>{t('subReason')}</strong> {words.reason}</p>
          <div className="lp-research-brief-tools">
            <span>{t('subOriginal')}</span><span>PDF</span><span>HTML</span>
            <SavePaper s={s} words={words} t={t} />
          </div>
        </div>
      </article>
      {papers.slice(1, s.unreadOnly ? 2 : undefined).map(title => (
        <article className="lp-research-row secondary" key={title}>
          <Byline t={t} topic={words.topic} />
          <h3>{title}</h3>
        </article>
      ))}
    </div>
  )
}

function Reader({ s, words, t }) {
  return (
    <div className="lp-research-reader">
      <aside className="lp-research-list">
        <div className="lp-research-day">{words.brief}</div>
        {papers.map((title, index) => <div className={index === 0 ? 'on' : ''} key={title}>
          <strong>{title}</strong><small>arXiv · 2026-12-{17 - index}</small>
        </div>)}
      </aside>
      <div className="lp-research-document">
        <div className="lp-research-doc-bar">
          <span className="lp-research-back"><ArrowLeft size={16} />{t('subscriptions')}</span>
          <span className={s.reading ? '' : 'on'}>{t('subAbstract')}</span>
          <span data-t="pdf" data-open={!!s.reading} className={s.reading ? 'on' : ''}>PDF</span>
          <span>HTML</span>
          <ExternalLink size={16} />
          <SavePaper s={s} words={words} t={t} />
        </div>
        <div className={s.reading ? 'lp-research-pdf' : 'lp-research-abstract'}>
          <article className={s.reading ? 'lp-feed-sheet' : ''}>
            {!s.reading && <Byline t={t} topic={words.topic} />}
            <h3>{papers[0]}</h3>
            <p className="lp-research-authors">{authors} · 2026</p>
            <h4>{t('subAbstract')}</h4>
            <p>{abstract}</p>
            {s.reading && <PressureMaps />}
          </article>
        </div>
      </div>
    </div>
  )
}

function Draft({ s, words, t }) {
  return (
    <div className="lp-body lp-research-draft">
      <aside className="lp-rail lp-research-outline">
        <p>{t('files')}</p>
        <span className="on">main.tex</span>
        <span>references.bib</span>
      </aside>
      <div className="lp-desk">
        <article className="lp-feed-sheet">
          <h3>{words.draft}</h3>
          <p className="lp-research-authors">A. Lin · Maya</p>
          <h4>1　{words.related}</h4>
          <p>{words.statement}{s.cited ? <mark> [1]</mark> : <i className="lp-caret you" />}{words.stop}
            {s.addition && <> <span className="lp-sel maya">{s.addition}</span><span className="lp-caret maya"><i>Maya</i></span></>}</p>
          {s.cited && <div className="lp-feed-citation"><h4>{words.references}</h4>[1] {authors}. {papers[0]}. 2026.</div>}
        </article>
      </div>
      <aside className="lp-research-refs">
        <header><BookMarked size={15} />{t('refs')}</header>
        <div className="lp-research-collection"><BookOpen size={15} />{words.team}<ChevronDown size={14} /></div>
        <article>
          <strong>{papers[0]}</strong>
          <small>{authors} · 2026</small>
          <span className="lp-research-save" data-t="insert" data-done={!!s.cited}>
            {s.cited ? <Check size={16} /> : <Quote size={16} />}{t(s.cited ? 'refsInserted' : 'refsCite')}
          </span>
        </article>
      </aside>
    </div>
  )
}

export function ResearchStage({ s, text, t, at, toolbar }) {
  const words = text.research
  return (
    <div className="lp-feed">
      {toolbar}
      {at === 'subscribe' ? <Plan s={s} words={words} t={t} />
        : at === 'coauthor' ? <Draft s={s} words={words} t={t} />
        : <>
          <Topics s={s} words={words} t={t} />
          {at === 'read' || s.selected ? <Reader s={s} words={words} t={t} /> : <Brief s={s} words={words} t={t} />}
        </>}
    </div>
  )
}
