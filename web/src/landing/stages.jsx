import { useMemo, useRef } from 'react'
import katex from 'katex'
import { ArrowLeft, BadgeCheck, Bold, BookOpen, Bot, Check, ChevronDown, CircleAlert, Copy, Database, Download, FileDiff, FileText, FolderArchive, GitCommitHorizontal, Globe, Italic, Link2, List, Lock, Mail, Play, Plug, Plus, Puzzle, Quote, Rss, ShieldCheck, Sparkles, StickyNote, Table2, TriangleAlert, Users, Wrench } from 'lucide-react'
import { CELL_TO, CITE_ITEMS, EQ_ADD, EQ_BASE, MAYA_FROM, REVIEW_RATINGS, SUG_FROM, WINDOWS } from './scenes.js'

/**
 * What the demo windows of the home page draw: the workspace (paper page and side panel), the
 * library and its reader, the desktop app compiling, and a server's terminal. All of it is DOM
 * that follows the app's own screens; nothing here is wired to the app.
 */

const Dots = () => <span className="lp-thinking"><span /><span /><span /></span>

function Caret({ who }) {
  return <span className={`lp-caret ${who}`}><i>{who === 'lin' ? 'Lin' : 'Maya'}</i></span>
}

/** Renders the last LaTeX that parsed, so a half-typed command does not flash an error. */
function Equation({ source }) {
  const last = useRef('')
  const html = useMemo(() => {
    try { last.current = katex.renderToString(source, { displayMode: true, throwOnError: true }) } catch { /* keep the previous render */ }
    return last.current
  }, [source])
  return <span dangerouslySetInnerHTML={{ __html: html }} />
}

/** Grey bars standing in for lines of text that the scene does not need. */
function Lines({ n, last = 62 }) {
  return <span className="lp-lines">{Array.from({ length: n }, (_, index) => <i key={index} style={index === n - 1 ? { width: `${last}%` } : undefined} />)}</span>
}

function Term({ title, lines, className = '' }) {
  return (
    <div className={`lp-term ${className}`}>
      <p><i /><i /><i /><span>{title}</span></p>
      <pre>{lines.map(([tone, content], index) => <span key={index} className={tone}>{content}{'\n'}</span>)}</pre>
    </div>
  )
}

function Toast({ s }) {
  return s.toast ? <div className="lp-toast" key={s.toast}><Check size={13} />{s.toast}</div> : null
}

function Bar({ s, text, t, view = 'visual', mode = false, desktop = false, children }) {
  return (
    <div className="lp-bar">
      {desktop && <span className="lp-lights"><i /><i /><i /></span>}
      <span className="brand-mark small" />
      <span className="lp-project">few-shot-transfer</span>
      <span className="lp-tabs">
        <i className={view === 'source' ? 'on' : ''}>{t('source')}</i>
        <i className={view === 'visual' ? 'on' : ''}>{t('visual')}</i>
        <i className={view === 'pdf' ? 'on' : ''}>PDF</i>
      </span>
      {mode && (
        <span className="lp-tabs lp-mode">
          <i className={s.mode === 'suggest' ? '' : 'on'}>{t('editing')}</i>
          <i className={s.mode === 'suggest' ? 'on' : ''} data-t="mode-suggest">{t('suggesting')}</i>
        </span>
      )}
      {children}
      <span className="lp-people">
        <b className="you">{text.ui.you}</b><b className={`lin${s.linOn ? ' live' : ''}`}>L</b><b className={`maya${s.mayaOn ? ' live' : ''}`}>M</b>
      </span>
    </div>
  )
}

function SiteBar({ text, t }) {
  return (
    <div className="lp-bar">
      <span className="brand-mark small" />
      <span className="lp-project serif">Miraleaf</span>
      <span className="lp-tabs lp-sitenav"><i>{t('projects')}</i><i className="on">{t('library')}</i></span>
      <span className="lp-people"><b className="you">{text.ui.you}</b></span>
    </div>
  )
}

/* ---------- the paper ---------- */

function ResultsTable({ s, edit = false }) {
  const bold = value => s.rowBold ? <b>{value}</b> : value
  return (
    <>
      <p className="lp-caption">Table 1: Accuracy (%) on mini-ImageNet.</p>
      <table className="lp-table">
        <thead><tr><th>Method</th><th>1-shot</th><th>5-shot</th><th>10-shot</th></tr></thead>
        <tbody>
          <tr><td>ClassMean</td><td>49.4</td><td>68.2</td><td>74.1</td></tr>
          <tr><td>MPR</td><td>54.6</td><td>71.8</td><td>77.0</td></tr>
          {edit ? (
            <tr className={s.rowSel ? 'picked' : ''}>
              <td>Ours</td>
              <td data-t="row-first">{bold('58.9')}</td>
              <td data-t="cell" className={s.cell ? 'editing' : ''}>
                {s.cell ? <code><span className={s.cell.all ? 'lp-sel you' : ''}>{s.cell.text}</span><span className="lp-caret you" /></code> : bold(s.cellVal)}
              </td>
              <td data-t="row-last">{bold('79.4')}
                {s.rowSel && <span className="lp-tools"><i data-t="bold" className={s.rowBold ? 'on' : ''}><Bold size={13} /></i><i><Italic size={13} /></i></span>}
              </td>
            </tr>
          ) : <tr><td>Ours</td><td><b>58.9</b></td><td><b>{CELL_TO}</b></td><td><b>79.4</b></td></tr>}
        </tbody>
      </table>
    </>
  )
}

function Paper({ s, text, page = 'method' }) {
  const ui = text.ui
  const head = (
    <>
      <h3>Masked Pretraining Improves Few-Shot Transfer</h3>
      <p className="lp-authors">Lin Wei &nbsp;·&nbsp; Maya Okafor &nbsp;·&nbsp; Ada Rossi</p>
    </>
  )
  if (page === 'results') {
    return (
      <div className="lp-page">
        {head}
        <h4>4&nbsp;&nbsp;Experiments</h4>
        <p className="lp-para">
          {'We evaluate on mini-ImageNet over 600 test episodes and report mean accuracy. '}
          <span data-t="claim" className={`lp-claim${s.linked ? ' ok' : ''}${s.trace ? ' on' : ''}`}>
            {'Our model reaches '}
            <span data-t="num" className={s.lint ? 'lp-flag' : s.numSel ? 'lp-sel you' : ''}>{s.num}{s.numEdit && <span className="lp-caret you" />}</span>
            % 5-shot accuracy, 4.1 points above MPR
          </span>
          {' (Table 1), and the margin is widest at 1-shot.'}
        </p>
        <ResultsTable s={s} />
        <h4>4.1&nbsp;&nbsp;Ablations</h4>
        <p className="lp-para">Removing the alignment term costs 2.3 points at 5-shot, and a masking ratio of 0.75 works best at every shot count.</p>
        <Lines n={3} />
      </div>
    )
  }
  const rewriting = s.diff === 'sentence'
  const diff = rewriting && s.agent === 'proposal'
  const clean = rewriting && s.agent === 'accepted'
  const tail = s.diff === 'tail' && (s.agent === 'proposal' || s.agent === 'accepted') ? s.agent : null
  const added = (state, content) => state === 'ins' ? <ins>{content}</ins> : state === 'plain' ? (s.marked ? <span className="lp-add">{content}</span> : content) : null
  const commented = s.panel === 'comments' && s.th !== 'resolved'
  const needle = s.cite?.includes('{') ? s.cite.slice(s.cite.indexOf('{') + 1).toLowerCase() : null
  const offers = needle === null ? [] : CITE_ITEMS.filter(([key, note]) => `${key} ${note}`.toLowerCase().includes(needle))
    .sort((a, b) => (b[0].startsWith(needle) - a[0].startsWith(needle)) || a[0].localeCompare(b[0]))
  const opening = <>In order to learn useful representations, we {s.trim ? (s.marked && <span className="lp-rm">basically </span>) : 'basically '}reconstruct</>
  return (
    <div className="lp-page">
      {head}
      <div className={`lp-abstract${s.absFlag ? ' flag' : ''}`}>
        <b>Abstract</b>
        <p>Few-shot transfer remains brittle when the pretraining objective ignores downstream structure. We show that masked pretraining with an alignment term closes most of this gap<span className="lp-typed lin">{s.lin}</span>{s.linOn && s.sug === 'idle' && <Caret who="lin" />}.</p>
      </div>
      <h4>3.2&nbsp;&nbsp;Objective</h4>
      <p className="lp-para">
        <span data-t="sentence" className={s.sentSel ? 'lp-sel you' : ''}>
          {clean ? 'We reconstruct' : <>{diff ? <del>{opening}</del> : opening}{diff && <ins>We reconstruct</ins>}</>}
          {' the masked patches'}
          <span className="lp-cite-at" data-t="cite-at">
            {s.cite !== null && <>{' '}<code className="lp-cite-src">{s.cite}<span className="lp-caret you" /></code></>}
            {offers.length > 0 && (
              <span className="lp-suggest">
                {offers.map(([key, note], index) => <span key={key} className={index === 0 ? 'on' : ''} data-t={index === 0 ? 'cite-pick' : undefined}><b>{key}</b><em>{note}</em></span>)}
              </span>
            )}
            {s.citeDone && <span className="lp-cited">{' (Ito et al., 2022)'}</span>}
          </span>
          {' and '}
          {!clean && (diff ? <del>also </del> : 'also ')}
          align the pooled representation with its unmasked view.
        </span>
        {' The two terms are optimised jointly, and '}
        <span className={s.revFocus ? 'lp-flag' : commented ? 'lp-cmt' : ''}>the alignment weight</span>
        {added(s.lam, ' (λ = 0.5)')}{' '}
        {s.mayaText === null ? <span className={s.mayaSel ? 'lp-sel maya' : ''}>{MAYA_FROM}</span> : <span className="lp-typed maya">{s.mayaText}</span>}
        {s.mayaOn && <Caret who="maya" />}{' '}
        <span className="lp-sug-at" data-t="sug-at">
          {s.sug === 'idle' && <span className={s.sugSel ? 'lp-sel you' : ''}>{SUG_FROM}</span>}
          {(s.sug === 'typing' || s.sug === 'open') && <><del>{SUG_FROM}</del><ins>{s.sugText}</ins>{s.sug === 'typing' && <span className="lp-caret you" />}</>}
          {s.sug === 'accepted' && s.sugText}
          {s.sug === 'open' && (
            <span className="lp-sug">
              <b>{ui.yourSuggestion}</b>
              {s.linOn ? <em className="lin">L<Check size={11} /></em> : <em><Check size={11} /></em>}
            </span>
          )}
        </span>
        .
        {tail === 'proposal' && <ins>{' We choose λ on held-out classes.'}</ins>}
        {tail === 'accepted' && ' We choose λ on held-out classes.'}
      </p>
      <div className={`lp-eq${s.eqEdit ? ' editing' : ''}`} data-t="eq">
        <Equation source={s.eqSrc} />
        <span className="lp-eqno">(2)</span>
        {s.eqEdit && <code className="lp-eqsrc">{s.eqSrc}<span className="lp-caret you" /></code>}
      </div>
      <ResultsTable s={s} edit />
    </div>
  )
}

/* ---------- side panels ---------- */

function ProposalCard({ s, text, t, name = 'accept' }) {
  const settled = s.agent === 'accepted'
  return (
    <div className={`lp-card${settled ? ' done' : ''}`}>
      <strong>{text.ui.hunk}</strong>
      <small><Check size={12} />{text.ui.checks}</small>
      {settled
        ? <span className="lp-accepted"><Check size={13} />{text.ui.accepted}</span>
        : <span className="lp-actions"><i data-t={name} className="accept">{t('accept')}</i><i>{t('reject')}</i></span>}
    </div>
  )
}

function AgentBody({ s, text, t }) {
  const ui = text.ui
  const answered = s.agent === 'proposal' || s.agent === 'accepted'
  return (
    <>
      <div className="lp-chat">
        {s.out && <p className="lp-outside"><Plug size={12} />{t('outsideAgent')}<b>Claude Code</b><em>{s.out === 'taken' || s.out === 'done' ? ui.taken : ui.connected}</em></p>}
        {!s.sent && <div className="lp-chips"><i>{t('quickPolish')}</i><i>{t('quickEvidence')}</i><i>{t('quickReview')}</i></div>}
        {s.sent && <div className="lp-msg">{s.prompt}</div>}
        {s.out === 'waiting' && <p className="lp-wait"><Dots />{t('waitingOutside')}</p>}
        {s.agent === 'thinking' && <Dots />}
        {s.out && s.termN >= 2 && <p className="lp-toolnote"><Wrench size={11} />read_file main.tex</p>}
        {s.out && answered && <div className="lp-reply">{ui.outReply}</div>}
        {answered && <ProposalCard s={s} text={text} t={t} />}
      </div>
      <div className="lp-compose" data-t="compose">{s.sent ? '' : s.prompt}{!s.sent && s.prompt && <span className="lp-caret you" />}{!s.sent && !s.prompt && <em>{t('askAgent')}…</em>}</div>
    </>
  )
}

function ReviewerBody({ s, text }) {
  const ui = text.ui
  return (
    <div className="lp-revs">
      {s.rev === 'idle' && <span className="lp-rev-start" data-t="rev-start"><Sparkles size={13} />{ui.revStart}<small>NeurIPS</small></span>}
      {s.rev !== 'idle' && ui.reviewLines.map((line, index) => (
        <div key={line} className={`lp-rev${index === 0 && s.revFocus ? ' on' : ''}`} data-t={`rev-${index}`}>
          <b>R{index + 1}</b>
          {index < s.revN
            ? <><small>{ui.rating} {REVIEW_RATINGS[index]}</small><p>{line}</p></>
            : <small className="lp-thinking"><span /><span /><span />{ui.revReading}</small>}
        </div>
      ))}
    </div>
  )
}

function CommentsBody({ s, text, t }) {
  const ui = text.ui
  const done = s.th === 'resolved'
  return (
    <div className="lp-threads">
      <div className={`lp-thread${done ? ' done' : ''}`}>
        <q>the alignment weight</q>
        <p><b className="maya">M</b><span><strong>Maya</strong>{ui.cmText}</span></p>
        {s.th === 'thinking' && <p><b className="ai"><Sparkles size={11} /></b><Dots /></p>}
        {(s.th === 'answered' || done) && <p><b className="ai"><Sparkles size={11} /></b><span><strong>Agent</strong>{ui.cmReply}</span></p>}
        {s.th === 'answered' && <div className="lp-card"><strong>{ui.hunk}</strong><span className="lp-actions"><i data-t="th-accept" className="accept">{t('accept')}</i><i>{t('reject')}</i></span></div>}
        {s.th === 'open' && <span className="lp-actions"><i>{t('reply')}</i><i data-t="th-ai" className="ai"><Sparkles size={12} />{ui.letAi}</i></span>}
        {done && <span className="lp-accepted"><Check size={13} />{t('resolved')}</span>}
      </div>
    </div>
  )
}

/** The records a logged run brings, in the order the chain reads; `at` is when each appears. */
const RECORDS = [
  { kind: 'kindArtifact', Icon: Table2, name: 'Table 1', meta: 'tab:main', at: 4 },
  { kind: 'kindRun', Icon: Play, name: 'run-0412', meta: 'acc_5shot=0.759', at: 1 },
  { kind: 'kindCommit', Icon: GitCommitHorizontal, name: 'a3f9c1e', meta: 'train.py', at: 2 },
  { kind: 'kindDataset', Icon: Database, name: 'miniImageNet', meta: 'v2', at: 3 },
]

function GraphBody({ s, text, t }) {
  const ui = text.ui
  return (
    <div className="lp-graph">
      {s.lint && <p className="lp-lint warn"><TriangleAlert size={13} /><span><b>{ui.mismatch}</b>{ui.mismatchText}</span></p>}
      {s.hint && <p className="lp-lint"><Link2 size={13} /><span>{ui.hintText}</span><i data-t="g-link">{ui.link}</i></p>}
      <h5>{t('claims')}</h5>
      <div className={`lp-node claim${s.trace ? ' on' : ''}`}>
        <Quote size={13} /><b>{ui.claimTitle}</b>
        {s.lint ? <em><TriangleAlert size={12} /></em> : !s.linked && <em>{t('unsupported')}</em>}
      </div>
      {!s.linked && s.logN > 0 && <h5>{ui.records}</h5>}
      <div className={`lp-nodes${s.linked ? ' linked' : ''}${s.trace ? ' on' : ''}`}>
        {RECORDS.filter(record => s.logN >= record.at).map(({ kind, Icon, name, meta }) => (
          <div key={kind} className="lp-node"><Icon size={13} /><small>{ui[kind]}</small><b>{name}</b><code>{meta}</code></div>
        ))}
      </div>
    </div>
  )
}

const JOURNALS = ['Nature (Article)', 'PLOS ONE', 'IEEE journals', 'Physical Review Letters']
const JOURNAL = 'IEEE journals'

function SubmitBody({ s, text, t, at }) {
  const ui = text.ui
  const drafted = s.rv === 'drafted'
  return (
    <div className="lp-submit">
      <p className="lp-seg">{[['checks', ui.tabChecks], ['revision', ui.tabRevision], ['export', ui.tabExport]].map(([key, label]) => <i key={key} className={s.tab === key ? 'on' : ''}>{label}</i>)}</p>
      {s.tab === 'checks' && (
        <>
          <div className="lp-select" data-t="chk-profile">
            <span>{s.profile ? JOURNAL : ui.custom}</span><ChevronDown size={13} />
            {s.menu && <span className="lp-menu">{JOURNALS.map(name => <i key={name} className={name === JOURNAL ? 'on' : ''} data-t={name === JOURNAL ? 'chk-opt' : undefined}>{name}</i>)}</span>}
          </div>
          <div className="lp-tiles">
            <span className={s.profile ? 'bad' : ''}><small>{ui.cAbstract}</small><b>268{s.profile && <em> / 250</em>}</b></span>
            <span><small>{ui.cMain}</small><b>5 120</b></span>
            <span><small>{ui.cFigs}</small><b>6</b></span>
            <span><small>{ui.cRefs}</small><b>41</b></span>
          </div>
          {s.profile && <p className={`lp-issue${s.absFlag ? ' on' : ''}`} data-t="chk-issue"><CircleAlert size={13} /><span><b>{t('checksErrors')}</b>{ui.cAbstract} 268 / 250</span><code>main.tex:18</code></p>}
        </>
      )}
      {s.tab === 'revision' && s.rv === 'idle' && <p className="lp-paste" data-t="rv-paste"><em>{t('revPaste')}</em></p>}
      {s.tab === 'revision' && s.rv === 'pasted' && <><p className="lp-paste">{ui.letter}</p><i className="lp-btn" data-t="rv-split">{ui.split}</i></>}
      {s.tab === 'revision' && s.rv !== 'idle' && s.rv !== 'pasted' && (
        <>
          <p className="lp-rv-head"><b>R1</b><span>{ui.progress[drafted ? 1 : 0]}</span><i data-t="rv-draft"><Sparkles size={12} />{t('revAgentAll')}</i></p>
          {at === 'marked' && (
            <>
              <p className="lp-rv-box"><b><FileDiff size={13} />{t('revMarked')}</b><span /><i data-t="rv-build" className={s.marked ? 'done' : ''}>{s.building ? <Dots /> : s.marked ? <><Check size={12} />PDF</> : ui.build}</i></p>
              <p className="lp-rv-box"><b><Mail size={13} />{t('revLetter')}</b><span className="lp-files"><i>.tex</i><i>.md</i><i data-t="rv-docx">.docx</i></span></p>
            </>
          )}
          {ui.points.slice(0, at === 'marked' ? 1 : 2).map((point, index) => {
            const answered = index === 0 && drafted
            return (
              <div className={`lp-point${answered ? ' set' : ''}`} key={point}>
                <b>R1.{index + 1}{answered && <Check size={11} />}</b>
                <p>{point}</p>
                {index === 0 && s.rv === 'drafting' ? <Dots /> : <span className="lp-answer">{answered ? ui.response : <em>{ui.respond}</em>}</span>}
                {answered && <code>main.tex · 3.2 <ins>(λ = 0.5)</ins></code>}
              </div>
            )
          })}
        </>
      )}
      {s.tab === 'export' && (
        <>
          <p className="lp-files big"><i className="primary" data-t="ex-word"><FileText size={13} />{t('exportWord')}</i><i><FolderArchive size={13} />{ui.sourceZip}</i></p>
          {s.ex === 'busy' && <Dots />}
          {s.ex === 'done' && <p className="lp-exported"><Check size={13} /><span><b>{t('exportDone')}</b>few-shot-transfer.docx · 82 KB</span></p>}
          {s.aiu && (
            <div className="lp-aiuse">
              <p className="lp-aiuse-head"><Bot size={13} /><b>{ui.aiTitle}</b><i className="lp-copy" data-t="ai-copy">{s.copied ? <Check size={12} /> : <Copy size={12} />}{ui.copy}</i></p>
              <p className="lp-aiuse-agent">{ui.aiAgent}</p>
              <p className="lp-seg small">{ui.aiStyles.map((label, index) => <i key={label} className={index === 0 ? 'on' : ''}>{label}</i>)}</p>
              <p className="lp-aiuse-draft">{s.stmt}{s.stmt && s.stmt !== ui.stmt && <span className="lp-caret you" />}</p>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** The exported file as Word would open it. */
function Docx({ text }) {
  return (
    <div className="lp-docx">
      <p className="lp-docx-bar"><b>W</b>few-shot-transfer.docx</p>
      <div className="lp-docx-body">
        <h6>Masked Pretraining Improves Few-Shot Transfer</h6>
        <small>Lin Wei, Maya Okafor, Ada Rossi</small>
        <strong>3.2 Objective</strong>
        <p>In order to learn useful representations, we basically reconstruct the masked patches and also align the pooled representation with its unmasked view.</p>
        <div className="lp-docx-eq"><Equation source={EQ_BASE + EQ_ADD} /></div>
        <table>
          <tbody>
            <tr><td>Method</td><td>1-shot</td><td>5-shot</td><td>10-shot</td></tr>
            <tr><td>MPR</td><td>54.6</td><td>71.8</td><td>77.0</td></tr>
            <tr><td>Ours</td><td>58.9</td><td>75.9</td><td>79.4</td></tr>
          </tbody>
        </table>
      </div>
      <p className="lp-docx-note"><Check size={12} />{text.ui.docxNote}</p>
    </div>
  )
}

/* ---------- the workspace ---------- */

const PANEL_LABEL = { agent: 'agent', comments: 'comments', reviewer: 'insights', graph: 'graph', submit: 'submit', refs: 'refs', cites: 'comments' }
const OUTLINE = [['Abstract'], ['1 Introduction'], ['2 Related work'], ['3 Method'], ['3.1 Masking', 'sub'], ['3.2 Objective', 'sub'], ['4 Experiments'], ['4.1 Ablations', 'sub'], ['5 Conclusion']]

function Workspace({ s, text, t, at, page = 'method', tabs = ['agent', 'comments', 'reviewer'], float = false, mode = false, over = null }) {
  const here = page === 'results' ? ['4 Experiments'] : ['3 Method', '3.2 Objective']
  return (
    <>
      <Bar s={s} text={text} t={t} mode={mode} view={s.marked ? 'pdf' : 'visual'} />
      <div className="lp-body">
        <aside className="lp-rail">
          <p>{text.ui.outline}</p>
          {OUTLINE.map(([title, sub]) => (
            <span key={title} className={`${sub ?? ''}${here.includes(title) ? ' on' : ''}`}>
              {title}
              {title === 'Abstract' && s.linOn && <em className="lin" />}
              {title === '3 Method' && s.mayaOn && <em className="maya" />}
            </span>
          ))}
        </aside>
        <div className="lp-desk">
          {s.marked && <p className="lp-banner"><FileDiff size={13} />{text.ui.markedBanner}</p>}
          <Paper s={s} text={text} page={page} />
          {over}
          <Toast s={s} />
        </div>
        <aside className={`lp-panel${float ? ' float' : ''}`}>
          <p className="lp-panel-tabs">
            {tabs.map(key => <i key={key} className={s.panel === key ? 'on' : ''} data-t={`tab-${key}`}>{key === 'agent' && <Sparkles size={13} />}{t(PANEL_LABEL[key])}</i>)}
          </p>
          {s.panel === 'reviewer' && <ReviewerBody s={s} text={text} />}
          {s.panel === 'comments' && <CommentsBody s={s} text={text} t={t} />}
          {s.panel === 'graph' && (s.claim === undefined ? <GraphBody s={s} text={text} t={t} /> : <ClaimsBody s={s} text={text} t={t} />)}
          {s.panel === 'refs' && <RefsBody s={s} text={text} t={t} />}
          {s.panel === 'cites' && <CitesBody s={s} text={text} />}
          {s.panel === 'submit' && <SubmitBody s={s} text={text} t={t} at={at} />}
          {s.panel === 'agent' && <AgentBody s={s} text={text} t={t} />}
        </aside>
      </div>
    </>
  )
}

/* ---------- checking: the references, the citations, the numbers ---------- */

const AUDIT = [
  { key: 'ito2022masked', title: 'Masked Patch Recovery Scales Visual Pretraining', meta: 'CVPR 2022', status: 'verified' },
  { key: 'feld2017class', title: 'Class-Mean Embeddings for Few-shot Learning', meta: 'NeurIPS 2017', status: 'verified' },
  { key: 'brandao2017translation', title: 'Translation Without Recurrence', meta: 'NeurIPS 2019', fixed: 'NeurIPS 2017', status: 'mismatch' },
  { key: 'li2023episodic', title: 'Few-Shot Masked Pretraining Yields Universal Episodic Learners', meta: 'J. Visual Learning 2023', status: 'notfound' },
]

/** The Refs panel's "In paper" side: each entry held to its record. */
function RefsBody({ s, text, t }) {
  const ui = text.ui
  return (
    <div className="lp-refs">
      <p className="lp-refs-head"><span className="lp-seg small"><i>{t('refsLibrary')}</i><i className="on">{t('refsPaper')} 4</i></span><i className="lp-audit" data-t="au-run">{s.au === 'running' ? <Dots /> : <ShieldCheck size={12} />}{ui.audit}</i></p>
      {AUDIT.map((entry, index) => {
        const status = entry.status === 'mismatch' && s.auFixed ? 'verified' : entry.status
        return (
          <div key={entry.key} className="lp-ref">
            <code>{entry.key}</code>
            <b>{entry.title}</b>
            <small>{entry.status === 'mismatch' && s.auFixed ? entry.fixed : entry.meta}</small>
            {s.auN > index && (
              <p className="lp-ref-row">
                <em className={`lp-badge ${status}`}>{ui[`au_${status}`]}</em>
                {status === 'mismatch' && <><span>{ui.auYear}</span><i className="lp-btn small" data-t="au-fix">{ui.useRecord}</i></>}
                {status === 'notfound' && <i className="lp-btn ghost small">{ui.confirm}</i>}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** Citations held to their sources: the passage a verdict rests on, or a doubt for the authors. */
function CitesBody({ s, text }) {
  const ui = text.ui
  return (
    <div className="lp-threads lp-cites">
      <div className={`lp-cite-check${s.ciN >= 1 ? ' ok' : ''}`}>
        <q>{ui.ciSentence1}<code>{'\\cite{ito2022masked}'}</code></q>
        {s.ciN >= 1 ? <p><Check size={12} /><span><strong>{ui.ciSupported} · p. 3</strong>{ui.ciQuote}</span></p> : <p className="dim"><Dots /></p>}
      </div>
      <div className={`lp-cite-check${s.ciN >= 2 ? ' bad' : ''}`}>
        <q>{ui.ciSentence2}<code>{'\\cite{brandao2017translation}'}</code></q>
        {s.ciN >= 2 ? <p><TriangleAlert size={12} /><span><strong>{ui.ciNot}</strong>{ui.ciNote}</span></p> : s.ciN >= 1 ? <p className="dim"><Dots /></p> : null}
      </div>
    </div>
  )
}

/** A claim an agent checked against its runs, which a person confirms. */
function ClaimsBody({ s, text, t }) {
  const ui = text.ui
  return (
    <div className="lp-graph">
      <h5>{t('claims')}</h5>
      <div className={`lp-node claim${s.claim === 'confirmed' ? ' on' : ''}`}>
        <Quote size={13} /><b>{ui.claimTitle}</b>
        {s.claim === 'checked' && <em className="lp-chip">{ui.clChecked}</em>}
        {s.claim === 'confirmed' && <em className="lp-chip ok"><BadgeCheck size={12} />{ui.clConfirmed}</em>}
      </div>
      {s.claim !== 'none' && <p className="lp-lint"><Sparkles size={13} /><span><b>Claude Code</b>{ui.clNote}</span>{s.claim === 'checked' && <i data-t="cl-confirm">{ui.confirm}</i>}</p>}
      {(s.vt >= 2 || s.claim !== 'none') && (
        <>
          <h5>{ui.records}</h5>
          <div className={`lp-nodes linked${s.claim === 'confirmed' ? ' on' : ''}`}>
            {[['results#7', 'acc_5shot=0.759'], ['results#12', 'acc_5shot=0.718']].map(([name, meta]) => <div key={name} className="lp-node"><Play size={13} /><small>{ui.kindRun}</small><b>{name}</b><code>{meta} · keep</code></div>)}
          </div>
          <p className="lp-dropped">{ui.dropped}</p>
        </>
      )}
    </div>
  )
}

/* ---------- the library and its reader ---------- */

const PAPERS = [
  ['Masked Patch Recovery Scales Visual Pretraining', 'Hanae Ito, Corin Albers, Sunniva Dahl et al.', '2022 · CVPR'],
  ['BareMask: A Minimal Recipe for Masked Image Pretraining', 'Ruolan Qiu, Jinhe Shao, Meilin Fang et al.', '2022 · CVPR'],
  ['Codebook Targets for Masked Image Pretraining', 'Anouk Bree, Emre Aksoy, Dalia Said, Jun Mori', '2022 · ICLR'],
  ['Class-Mean Embeddings for Few-shot Learning', 'Nora Feld, Kwame Sarpong, Ruben Zeller', '2017 · NeurIPS'],
]
/** One row per paper above: how it masks, what it reconstructs, which backbone it trains. */
const ASPECTS = [
  ['75% random', 'raw pixels, ℓ2', 'plain S/B/L'],
  ['50% random, 16 px', 'downsampled image', 'pyramid'],
  ['35% blockwise', 'codebook indices', 'plain B/L'],
]
const QUOTE = 'we hide most patches of an image and train an encoder to restore the pixels'

function LibraryView({ s, text, t }) {
  const ui = text.ui
  return (
    <>
      <SiteBar text={text} t={t} />
      <div className="lp-body lp-lib">
        <aside className="lp-rail">
          <p>{t('library')}</p>
          <span>{t('libPersonal')}<small>12</small></span>
          <span className="sub on">{ui.collection}<small>{4 + s.added + s.clipped}</small></span>
          <span className="add"><Plus size={12} />{ui.newCollection}</span>
          <div className="lp-clipper"><b><Puzzle size={12} />{t('libClipper')}</b>Chrome · Safari</div>
        </aside>
        <div className="lp-lib-main">
          <p className="lp-lib-head"><b className="serif">{ui.collection}</b><small>{ui.members}</small><i><Users size={12} />{t('share')}</i><i><Download size={12} />BibTeX</i></p>
          <p className="lp-lib-add">
            <span data-t="lib-paste">{s.paste ? <>{s.paste}<span className="lp-caret you" /></> : <em>{ui.pastePlaceholder}</em>}</span>
            <i data-t="lib-add">{s.adding ? <Dots /> : <><Plus size={13} />{t('libAdd')}</>}</i>
          </p>
          <p className="lp-lib-tools">
            <span className="lp-kinds">{ui.kinds.map((kind, index) => <i key={kind} className={index === 0 ? 'on' : ''}>{kind}</i>)}</span>
            {s.table && <i className="lp-extract" data-t="lib-extract"><Sparkles size={12} />{ui.extract}</i>}
            <span className="lp-tabs lp-views"><i className={s.table ? '' : 'on'}><List size={13} /></i><i className={s.table ? 'on' : ''} data-t="lib-table"><Table2 size={13} /></i></span>
          </p>
          {s.table ? (
            <table className="lp-aspects">
              <thead><tr>{ui.columns.map(column => <th key={column}>{column}</th>)}</tr></thead>
              <tbody>
                {ASPECTS.map((row, r) => (
                  <tr key={PAPERS[r][0]}>
                    <td><b>{PAPERS[r][0]}</b><small>{PAPERS[r][1]}</small></td>
                    {row.map((value, c) => <td key={value}>{r * 3 + c < s.cells ? <code>{value}</code> : <em>—</em>}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="lp-lib-split">
              <div className="lp-items">
                {s.clipped && <p className="fresh"><Rss size={14} /><span><b>Patch Masking, Step by Step</b><small>patchnotes.example · {ui.kindBlog}</small></span></p>}
                {s.added && <p className={`fresh${s.clipped ? '' : ' on'}`}><FileText size={14} /><span><b>Translation Without Recurrence</b><small>Mateus Brandão, Ingrid Solheim, Kofi Antwi et al. · 2017 · arXiv</small></span></p>}
                {PAPERS.map(([title, authors, venue]) => <p key={title}><FileText size={14} /><span><b>{title}</b><small>{authors} · {venue}</small></span></p>)}
              </div>
              {s.added && (
                <aside className="lp-detail">
                  <p><i>{ui.kindPaper}</i><code>arXiv</code><i className="read"><BookOpen size={12} />{t('libRead')}</i></p>
                  <b className="serif">Translation Without Recurrence</b>
                  <small>Mateus Brandão; Ingrid Solheim; Kofi Antwi; Jana Urbanek; …</small>
                  <code>{'\\cite{brandao2017translation}'}</code>
                  <code>arXiv:1706.90417</code>
                  <span><Lock size={11} />{ui.pdfFetched}</span>
                </aside>
              )}
            </div>
          )}
        </div>
        {s.clip && (
          <div className="lp-clip">
            <p><Puzzle size={12} />{t('libClipper')}</p>
            <b>Patch Masking, Step by Step</b>
            <small>patchnotes.example</small>
            <span><Check size={12} />{ui.clipped} {ui.collection}</span>
          </div>
        )}
        <Toast s={s} />
      </div>
    </>
  )
}

function ReaderView({ s, text, t }) {
  const ui = text.ui
  const notes = Number(s.hl) + Number(s.kept)
  return (
    <>
      <SiteBar text={text} t={t} />
      <p className="lp-reader-head">
        <i><ArrowLeft size={13} />{ui.backToLibrary}</i>
        <span><b className="serif">{PAPERS[0][0]}</b><small>{PAPERS[0][1]} · 2022</small></span>
        <em>{t('libSelectHint')}</em>
      </p>
      <div className="lp-body lp-reader">
        <div className="lp-desk">
          <div className="lp-page lp-pdf">
            <h3>{PAPERS[0][0]}</h3>
            <p className="lp-authors">Hanae Ito &nbsp; Corin Albers &nbsp; Sunniva Dahl &nbsp; Tarik Yildiz &nbsp; Ilona Hrubá &nbsp; Rhys Calder</p>
            <div className="lp-abstract">
              <b>Abstract</b>
              <Lines n={2} last={100} />
              <p>
                {'MPR takes two plain steps: '}
                <span className="lp-pick-at">
                  <span data-t="pdf-sent" className={`${s.hl ? 'lp-hl' : ''}${s.psel ? ' lp-sel you' : ''}`}>{QUOTE}</span>
                  {s.psel && <span className="lp-tools lp-pick"><i data-t="pdf-explain"><Sparkles size={12} />{t('libExplain')}</i><i data-t="pdf-hl" className={s.hl ? 'on' : ''}>{t('libHighlight')}</i></span>}
                </span>
                .
              </p>
              <Lines n={5} />
            </div>
            <h4>1&nbsp;&nbsp;Introduction</h4>
            <Lines n={7} />
          </div>
          <Toast s={s} />
        </div>
        <aside className="lp-panel float">
          <p className="lp-panel-tabs"><i className="on"><Sparkles size={13} />{t('libAskTab')}</i><i>{t('libNotesTab')}{notes > 0 && <small key={notes}>{notes}</small>}</i><i>{t('libFacetsTab')}</i></p>
          <div className="lp-chat">
            {s.ask !== 'idle' && <blockquote><span>p. 1 · {QUOTE}</span></blockquote>}
            {s.ask !== 'idle' && <div className="lp-msg">{ui.explainAsk}</div>}
            {s.ask === 'thinking' && <Dots />}
            {s.ask === 'answered' && <div className="lp-reply">{ui.explainAnswer}</div>}
            {s.ask === 'answered' && <span className={`lp-keep${s.kept ? ' done' : ''}`} data-t="keep">{s.kept ? <Check size={12} /> : <StickyNote size={12} />}{t('libKeepNote')}</span>}
          </div>
          <div className="lp-compose"><em>{ui.askPlaceholder}</em></div>
        </aside>
      </div>
    </>
  )
}

/* ---------- the desktop app and a server ---------- */

const SOURCE = [
  '\\documentclass{article}',
  '\\usepackage{pgfplots,booktabs}',
  '\\title{Masked Pretraining Improves',
  '  Few-Shot Transfer}',
  '\\begin{document}',
  '\\maketitle',
  '\\begin{abstract}',
  'Few-shot transfer remains brittle when',
  'the pretraining objective ignores …',
  '\\end{abstract}',
  '\\input{sections/method}',
  '\\input{sections/experiments}',
  '\\bibliography{refs}',
  '\\end{document}',
]
const BUILD_LOG = [
  ['', '$ latexmk -pdf main.tex'],
  ['bad', '! LaTeX Error: File `pgfplots.sty\' not found.'],
  ['', <>$ tlmgr install pgfplots <b>✓</b></>],
  ['', '$ latexmk -pdf main.tex'],
  ['ok', 'Output written on main.pdf (9 pages).'],
]
/** The page as the compiled PDF shows it: the paper with nothing in motion. */
const PRINTED = { ...WINDOWS.write.base, eqSrc: EQ_BASE + EQ_ADD, cellVal: CELL_TO, rowBold: true }

function DesktopView({ s, text, t }) {
  const ui = text.ui
  return (
    <>
      <Bar s={s} text={text} t={t} view="source" desktop>
        <i className="lp-compile" data-t="compile">{s.pdf === 'building' ? <Dots /> : <Play size={12} />}{t('compile')}</i>
        <code className="lp-engine">pdflatex</code>
      </Bar>
      <div className="lp-body lp-local">
        <div className="lp-src">
          <pre>{SOURCE.map((line, index) => <span key={index}><i>{index + 1}</i>{line}{'\n'}</span>)}</pre>
          {s.logN > 0 && <Term title="latexmk" className="log" lines={BUILD_LOG.slice(0, s.logN)} />}
        </div>
        <div className="lp-desk">
          <p className="lp-pdfbar">
            <b>main.pdf</b>
            {s.pdf === 'new' && <span>{ui.pages}</span>}
            {s.up && <em className={s.up}>{s.up === 'sharing' ? <Dots /> : <Check size={12} />}{ui[s.up]}</em>}
          </p>
          {s.pdf === 'new'
            ? <Paper s={PRINTED} text={text} />
            : <div className="lp-page lp-blank">{s.pdf === 'building' ? <Dots /> : <span>{ui.notBuilt}</span>}</div>}
          {s.peer && (
            <div className="lp-peer">
              <p><i /><i /><i /><span><Globe size={11} />{ui.peer}</span></p>
              <div>
                <span className="lp-thumb"><Lines n={6} /></span>
                <span>
                  <b>main.pdf</b>
                  <small>{ui.pdfBy}</small>
                  <i data-t="peer-dl" className={s.got ? 'done' : ''}>{s.got ? <Check size={12} /> : <Download size={12} />}{ui.download}</i>
                </span>
              </div>
            </div>
          )}
          <Toast s={s} />
        </div>
      </div>
    </>
  )
}

function HostView({ s, text }) {
  const caret = <span className="lp-caret you" />
  const lines = [['', <>$ {s.cmd1}{s.cmdN === 0 && caret}</>]]
  if (s.cmdN >= 1) lines.push(['', <>$ {s.cmd2}{s.cmdN === 1 && caret}</>])
  if (s.outN >= 1) lines.push(['dim', '[+] Building …'])
  if (s.outN >= 2) lines.push(['ok', ' ✔ Container miraleaf-miraleaf-1  Started'])
  return (
    <div className="lp-host">
      <Term title="ssh · your-server" className="full" lines={lines} />
      {s.site && (
        <div className="lp-site">
          <p><i /><i /><i /><span>localhost:3000</span></p>
          <div>
            <span className="brand-mark" />
            <b className="serif">Miraleaf</b>
            <small>{text.ui.signInTitle}</small>
            <em /><em />
            <i>{text.signIn}</i>
          </div>
        </div>
      )}
    </div>
  )
}

/* ---------- one stage per window ---------- */

const CODE = [
  'from miraleaf_logger import log_run',
  'log_run("run-0412",',
  '    metrics={"acc_5shot": 0.759},',
  '    datasets=[("miniImageNet", "v2")],',
  '    artifacts=[{"label": "tab:main"}])',
]

export function Stage({ id, s, at, text, t }) {
  const ui = text.ui
  const shared = { s, text, t, at }
  if (id === 'write') return <Workspace {...shared} mode />
  if (id === 'ai') {
    const calls = [['dim', `miraleaf · MCP · ${ui.connected}`], ['', <>● take_request <em>“{ui.prompt2}”</em></>], ['', '● read_file main.tex'], ['', '● propose_edit main.tex +1'], ['ok', '● finish_request']]
    return <Workspace {...shared} float over={s.termN > 0 && <Term title="Claude Code" className="over" lines={calls.slice(0, 1 + s.termN)} />} />
  }
  if (id === 'library') {
    if (s.view === 'reader') return <ReaderView {...shared} />
    if (s.view === 'cite') return <Workspace {...shared} />
    return <LibraryView {...shared} />
  }
  if (id === 'evidence') {
    const code = [...CODE.map(line => ['', line]), ['ok', `✓ ${ui.logged} run-0412 · a3f9c1e`]]
    return <Workspace {...shared} page="results" tabs={['graph', 'agent', 'comments']} float over={at === 'log' && s.codeN > 0 && <Term title="train.py" className="over" lines={code.slice(0, s.codeN)} />} />
  }
  if (id === 'verify') {
    const cites = [['dim', `miraleaf · MCP · ${ui.connected}`], ['', '● citation_contexts · 12'], ['', '● library_pdf_text ito2022masked p. 3'], ['ok', `● citation_record supported · ${ui.ciFound}`], ['', '● library_pdf_text brandao2017translation'], ['bad', '● citation_record unsupported']]
    const shell = [['', '$ miraleaf log-run --from results.tsv'], ['ok', `✓ ${ui.loggedRuns}`]]
    const over = at === 'cites' && s.vt > 0 ? <Term title="Claude Code" className="over" lines={cites.slice(0, s.vt)} />
      : at === 'claims' && s.vt > 0 ? <Term title="autoresearch" className="over" lines={shell.slice(0, s.vt)} /> : null
    return <Workspace {...shared} page="results" tabs={['refs', 'cites', 'graph', 'submit']} float over={over} />
  }
  if (id === 'submit') return <Workspace {...shared} tabs={['submit', 'agent', 'comments']} float over={s.ex === 'done' && <Docx text={text} />} />
  if (s.view === 'term') return <HostView {...shared} />
  return <DesktopView {...shared} />
}
