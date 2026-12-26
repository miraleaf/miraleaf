/**
 * The demo windows of the home page: what each stage starts from and the script of every scene.
 * A scene says how long it holds the stage, what it starts from (`start`), where it ends (`final`,
 * shown as it is when motion is reduced), and how it gets there (`run`). `start` and `final` may be
 * functions of the page's copy, for the scenes that end with typed text on screen.
 */

export const LIN_TEXT = ', improving 5-shot accuracy by 4.1 points across five benchmarks'
export const MAYA_FROM = 'is held fixed'
export const MAYA_TEXT = 'follows a cosine schedule'
export const EQ_BASE = '\\mathcal{L}(\\theta) = \\mathbb{E}_{x}\\big[\\lVert f_\\theta(\\tilde{x}) - x \\rVert_2^2\\big]'
export const EQ_ADD = ' + \\lambda\\,\\mathcal{L}_{\\mathrm{align}}'
export const CELL_FROM = '72.3'
export const CELL_TO = '75.9'
export const SUG_FROM = 'during warm-up'
export const SUG_TEXT = 'for the first ten epochs'
/** What the library offers after \cite{ — key, then authors, year and title, as the Visual view lists them. */
export const CITE_ITEMS = [
  ['feld2017class', 'Feld et al. 2017 — Class-Mean Embeddings for Few-shot Learning'],
  ['ito2022masked', 'Ito et al. 2022 — Masked Patch Recovery Scales Visual Pretraining'],
  ['qiu2022baremask', 'Qiu et al. 2022 — BareMask: A Minimal Recipe for Masked Image Pretraining'],
  ['varga2017learning', 'Varga et al. 2017 — Learning a Shared Initialization for Fast Adaptation of Deep Networks'],
]
export const REVIEW_RATINGS = [5, 6, 7]
export const NUM_FROM = '75.9'
export const NUM_TO = '76.4'
export const COMMANDS = ['cp .env.example .env', 'docker compose up -d --build']

const POINTER = { pointer: false, px: 560, py: 330, clicks: 0, pwho: '', toast: '' }

// 同一篇示例论文依次出现在简报、阅读器、文献面板和文稿中。
const research = [
  {
    key: 'subscribe', duration: 8800,
    final: text => ({ request: text.research.question + text.research.request, plan: true, subscribed: true }),
    async run({ type, point, click, set, sleep, text }) {
      await type('request', text.research.question + text.research.request, 34)
      await point('adjust')
      await click(1)
      set({ plan: true, pointer: false })
      await sleep(1050)
      await point('subscribe')
      await click(1)
      set({ subscribed: true, pointer: false })
    },
  },
  {
    key: 'brief', duration: 6100,
    final: { unreadOnly: true },
    async run({ set, point, click, sleep }) {
      await point('unread')
      await click(1)
      set({ unreadOnly: true })
      await sleep(450)
      await point('brief-paper')
      await click(1)
      set({ selected: true, pointer: false })
    },
  },
  {
    key: 'read', duration: 6700,
    final: { reading: true, saved: true },
    async run({ set, point, click, sleep }) {
      await sleep(650)
      await point('pdf')
      await click(1)
      set({ reading: true })
      await sleep(1350)
      await point('save')
      await click(1)
      set({ saved: true, pointer: false })
    },
  },
  {
    key: 'coauthor', duration: 7400,
    final: text => ({ cited: true, addition: text.research.addition }),
    async run({ set, point, click, sleep, type, text }) {
      await sleep(500)
      await point('insert')
      await click(1)
      set({ cited: true, pointer: false })
      await sleep(900)
      await type('addition', text.research.addition, 46)
    },
  },
]

/** Everything the paper page and the panel beside it can show. */
const PAPER = {
  ...POINTER,
  linOn: false, lin: '', mayaOn: false, mayaSel: false, mayaText: null,
  eqEdit: false, eqSrc: EQ_BASE, cell: null, cellVal: CELL_FROM, rowSel: false, rowBold: false,
  mode: 'edit', sug: 'idle', sugSel: false, sugText: '',
  sentSel: false, prompt: '', sent: false, agent: 'idle', diff: 'sentence', out: '', termN: 0,
  panel: 'agent', rev: 'idle', revN: 0, revFocus: false, th: 'open', lam: null,
  cite: null, citeDone: false,
  codeN: 0, logN: 0, hint: false, linked: false, trace: false, num: NUM_FROM, numSel: false, numEdit: false, lint: false,
  tab: 'checks', menu: false, profile: false, absFlag: false, rv: 'idle', building: false, marked: false, trim: false, ex: 'idle',
}

const write = [
  {
    key: 'collab', duration: 8200,
    final: { linOn: true, mayaOn: true, lin: LIN_TEXT, mayaText: MAYA_TEXT },
    async run({ set, sleep, type, text }) {
      set({ linOn: true })
      await sleep(500)
      await Promise.all([
        type('lin', LIN_TEXT, 44),
        (async () => {
          await sleep(700)
          set({ mayaOn: true, mayaSel: true })
          await sleep(1000)
          set({ mayaSel: false, mayaText: '' })
          await type('mayaText', MAYA_TEXT, 60)
        })(),
      ])
      await sleep(500)
      set({ toast: text.ui.synced })
    },
  },
  {
    key: 'formula', duration: 8200,
    final: { eqSrc: EQ_BASE + EQ_ADD },
    async run({ set, sleep, type, point, click, text }) {
      await point('eq')
      await click(2)
      set({ eqEdit: true })
      await sleep(700)
      await type('eqSrc', EQ_ADD, 55, EQ_BASE)
      await sleep(900)
      set({ eqEdit: false, toast: text.ui.savedEq })
    },
  },
  {
    key: 'table', duration: 9000,
    final: { cellVal: CELL_TO, rowBold: true },
    async run({ set, sleep, point, click, text }) {
      await point('cell')
      await click(1)
      set({ cell: { text: CELL_FROM, all: true } })
      await sleep(800)
      for (let n = 1; n <= CELL_TO.length; n++) { set({ cell: { text: CELL_TO.slice(0, n), all: false } }); await sleep(130) }
      await sleep(500)
      set({ cell: null, cellVal: CELL_TO, toast: text.ui.savedCell })
      await sleep(700)
      await point('row-first')
      set({ rowSel: true, toast: '' })
      await point('row-last')
      await sleep(300)
      await point('bold')
      await click(1)
      set({ rowBold: true })
    },
  },
  {
    key: 'suggest', duration: 10000,
    final: { mode: 'suggest', linOn: true, sug: 'accepted', sugText: SUG_TEXT },
    async run({ set, sleep, type, point, click, text }) {
      await point('mode-suggest')
      await click(1)
      set({ mode: 'suggest' })
      await sleep(500)
      await point('sug-at')
      set({ sugSel: true })
      await sleep(700)
      set({ sugSel: false, sug: 'typing', pointer: false })
      await type('sugText', SUG_TEXT, 60)
      await sleep(400)
      set({ sug: 'open' })
      await sleep(1400)
      set({ linOn: true })
      await sleep(1000)
      set({ sug: 'accepted', toast: text.ui.sugAccepted })
    },
  },
]

const ai = [
  {
    key: 'outside', duration: 12500,
    start: { out: 'idle', diff: 'tail' },
    final: text => ({ out: 'done', sent: true, prompt: text.ui.prompt2, agent: 'accepted', termN: 4 }),
    async run({ set, sleep, type, point, click, text }) {
      await point('compose')
      await click(1)
      await type('prompt', text.ui.prompt2, 50)
      await sleep(350)
      set({ sent: true, out: 'waiting', pointer: false })
      await sleep(1300)
      set({ termN: 1, out: 'taken' })
      await sleep(900)
      set({ termN: 2 })
      await sleep(900)
      set({ termN: 3, agent: 'proposal' })
      await sleep(700)
      set({ termN: 4, out: 'done' })
      await sleep(1300)
      await point('accept')
      await click(1)
      set({ agent: 'accepted' })
    },
  },
  {
    key: 'ask', duration: 10500,
    final: text => ({ agent: 'accepted', sent: true, prompt: text.ui.prompt }),
    async run({ set, sleep, type, point, click, text }) {
      await point('sentence')
      set({ sentSel: true })
      await sleep(600)
      await point('compose')
      await click(1)
      await type('prompt', text.ui.prompt, 50)
      await sleep(400)
      set({ sent: true, agent: 'thinking' })
      await sleep(1600)
      set({ agent: 'proposal', sentSel: false })
      await sleep(1800)
      await point('accept')
      await click(1)
      set({ agent: 'accepted' })
    },
  },
  {
    key: 'thread', duration: 10500,
    start: { panel: 'comments' },
    final: { th: 'resolved', lam: 'plain' },
    async run({ set, sleep, point, click }) {
      await sleep(700)
      await point('th-ai')
      await click(1)
      set({ th: 'thinking' })
      await sleep(1600)
      set({ th: 'answered', lam: 'ins' })
      await sleep(1900)
      await point('th-accept')
      await click(1)
      set({ th: 'resolved', lam: 'plain' })
    },
  },
  {
    key: 'review', duration: 10500,
    final: { panel: 'reviewer', rev: 'done', revN: 3, revFocus: true },
    async run({ set, sleep, point, click }) {
      await point('tab-reviewer')
      await click(1)
      set({ panel: 'reviewer' })
      await sleep(500)
      await point('rev-start')
      await click(1)
      set({ rev: 'run' })
      await sleep(1500)
      set({ revN: 1 })
      await sleep(900)
      set({ revN: 2 })
      await sleep(900)
      set({ revN: 3, rev: 'done' })
      await sleep(900)
      await point('rev-0')
      set({ revFocus: true })
    },
  },
]

const LIBRARY = { ...POINTER, query: '', detail: false, selected: 0, question: '', answered: false, evidence: false, choosing: false, added: false }

const library = [
  {
    key: 'organize', duration: 7900,
    final: text => ({ query: text.library.filter, detail: true }),
    async run({ set, sleep, type, point, click, text }) {
      await sleep(450)
      await point('library-search')
      await click(1)
      await type('query', text.library.filter, 120)
      await sleep(450)
      await point('library-title')
      await click(1)
      set({ detail: true, pointer: false })
    },
  },
  {
    key: 'read', duration: 9200,
    final: text => ({ question: text.library.readQuestion, answered: true, evidence: true }),
    async run({ set, sleep, type, point, click, text }) {
      await point('reader-question')
      await click(1)
      await type('question', text.library.readQuestion, 38)
      await point('reader-send')
      await click(1)
      await sleep(650)
      set({ answered: true, pointer: false })
      await sleep(950)
      await point('reader-citation')
      await click(1)
      set({ evidence: true, pointer: false })
    },
  },
  {
    key: 'compare', duration: 11600,
    final: text => ({ selected: 2, detail: true, question: text.library.compareQuestion, answered: true }),
    async run({ set, sleep, type, point, click, text }) {
      await point('library-select-0')
      await click(1)
      set({ selected: 1 })
      await point('library-select-1')
      await click(1)
      set({ selected: 2 })
      await point('library-ask')
      await click(1)
      set({ detail: true, pointer: false })
      await sleep(400)
      await point('compare-question')
      await click(1)
      await type('question', text.library.compareQuestion, 30)
      await point('compare-send')
      await click(1)
      await sleep(800)
      set({ answered: true, pointer: false })
    },
  },
  {
    key: 'cite', duration: 7600,
    start: { detail: true },
    final: { added: true },
    async run({ set, sleep, point, click }) {
      await sleep(500)
      await point('library-add-project')
      await click(1)
      set({ choosing: true })
      await sleep(450)
      await point('library-project')
      await click(1)
      set({ choosing: false, added: true, pointer: false })
    },
  },
]

const evidence = [
  {
    key: 'log', duration: 10500,
    final: { codeN: 6, logN: 4, hint: true },
    async run({ set, sleep, text }) {
      await sleep(500)
      for (let n = 1; n <= 5; n++) { set({ codeN: n }); await sleep(n === 1 ? 700 : 480) }
      await sleep(700)
      set({ codeN: 6 })
      for (let n = 1; n <= 4; n++) { await sleep(520); set({ logN: n }) }
      await sleep(500)
      set({ hint: true, toast: text.ui.runLogged })
    },
  },
  {
    key: 'link', duration: 9500,
    start: { logN: 4, hint: true },
    final: { linked: true, hint: false, trace: true },
    async run({ set, sleep, point, click, text }) {
      await sleep(600)
      await point('g-link')
      await click(1)
      set({ linked: true, hint: false })
      await sleep(1900)
      await point('claim')
      await click(1)
      set({ trace: true, toast: text.ui.traced })
    },
  },
  {
    key: 'check', duration: 9500,
    start: { logN: 4, linked: true },
    final: { num: NUM_TO, lint: true },
    async run({ set, sleep, type, point, click }) {
      await sleep(500)
      await point('num')
      await click(2)
      set({ numSel: true })
      await sleep(700)
      set({ numSel: false, numEdit: true, num: '', pointer: false })
      await type('num', NUM_TO, 170)
      await sleep(700)
      set({ numEdit: false })
      await sleep(600)
      set({ lint: true })
    },
  },
]

const submit = [
  {
    key: 'checks', duration: 9500,
    final: { profile: true, absFlag: true },
    async run({ set, sleep, point, click }) {
      await sleep(500)
      await point('chk-profile')
      await click(1)
      set({ menu: true })
      await sleep(600)
      await point('chk-opt')
      await click(1)
      set({ menu: false, profile: true })
      await sleep(1700)
      await point('chk-issue')
      await click(1)
      set({ absFlag: true })
    },
  },
  {
    key: 'revision', duration: 11500,
    start: { tab: 'revision' },
    final: { rv: 'drafted', lam: 'ins' },
    async run({ set, sleep, point, click }) {
      await sleep(400)
      await point('rv-paste')
      await click(1)
      set({ rv: 'pasted' })
      await sleep(1100)
      await point('rv-split')
      await click(1)
      set({ rv: 'points' })
      await sleep(1400)
      await point('rv-draft')
      await click(1)
      set({ rv: 'drafting' })
      await sleep(1700)
      set({ rv: 'drafted', lam: 'ins' })
    },
  },
  {
    key: 'marked', duration: 9500,
    start: { tab: 'revision', rv: 'drafted', lam: 'plain', trim: true },
    final: { marked: true },
    async run({ set, sleep, point, click, text }) {
      await sleep(500)
      await point('rv-build')
      await click(1)
      set({ building: true })
      await sleep(1500)
      set({ building: false, marked: true })
      await sleep(1900)
      await point('rv-docx')
      await click(1)
      set({ toast: text.ui.letterSaved })
    },
  },
  {
    key: 'export', duration: 8500,
    start: { tab: 'export' },
    final: { ex: 'done' },
    async run({ set, sleep, point, click }) {
      await sleep(500)
      await point('ex-word')
      await click(1)
      set({ ex: 'busy' })
      await sleep(1500)
      set({ ex: 'done' })
    },
  },
]

const LOCAL = { ...POINTER, view: 'app', logN: 0, pdf: 'none', up: '', peer: false, got: false, cmd1: '', cmd2: '', cmdN: 0, outN: 0, site: false }

const local = [
  {
    key: 'compile', duration: 10500,
    final: { logN: 5, pdf: 'new' },
    async run({ set, sleep, point, click, text }) {
      await sleep(400)
      await point('compile')
      await click(1)
      set({ pdf: 'building', logN: 1 })
      await sleep(900)
      set({ logN: 2 })
      await sleep(1000)
      set({ logN: 3 })
      await sleep(1500)
      set({ logN: 4 })
      await sleep(1200)
      set({ logN: 5, pdf: 'new', toast: text.ui.compiled })
    },
  },
  {
    key: 'share', duration: 10000,
    start: { logN: 5, pdf: 'new' },
    final: { up: 'shared', peer: true, got: true },
    async run({ set, sleep, point, click, text }) {
      await sleep(600)
      set({ up: 'sharing' })
      await sleep(1500)
      set({ up: 'shared' })
      await sleep(900)
      set({ peer: true, pwho: 'maya' })
      await sleep(1300)
      await point('peer-dl')
      await click(1)
      set({ got: true, toast: text.ui.downloaded })
    },
  },
  {
    key: 'selfhost', duration: 11000,
    start: { view: 'term' },
    final: { cmd1: COMMANDS[0], cmd2: COMMANDS[1], cmdN: 2, outN: 2, site: true },
    async run({ set, sleep, type }) {
      await sleep(400)
      await type('cmd1', COMMANDS[0], 40)
      await sleep(500)
      set({ cmdN: 1 })
      await type('cmd2', COMMANDS[1], 40)
      await sleep(600)
      set({ cmdN: 2, outN: 1 })
      await sleep(1000)
      set({ outN: 2 })
      await sleep(1000)
      set({ site: true })
    },
  },
]

/* Checking what a paper rests on: the references against their records, the citations against their sources, the
   numbers against their runs, and the record of what AI did. */
const VERIFY = { ...PAPER, panel: 'refs', au: 'idle', auN: 0, auFixed: false, auConfirmed: false, vt: 0, ciN: 0, claim: 'none', aiu: false, stmt: '', copied: false }

const verify = [
  {
    key: 'audit', duration: 11500,
    final: { au: 'done', auN: 4, auFixed: true },
    async run({ set, sleep, point, click, text }) {
      await sleep(400)
      await point('au-run')
      await click(1)
      set({ au: 'running' })
      for (let n = 1; n <= 4; n++) { await sleep(n === 1 ? 900 : 650); set({ auN: n }) }
      set({ au: 'done' })
      await sleep(900)
      await point('au-fix')
      await click(1)
      set({ auFixed: true, toast: text.ui.auFixedToast })
    },
  },
  {
    key: 'cites', duration: 11000,
    start: { panel: 'cites' },
    final: { vt: 6, ciN: 2 },
    async run({ set, sleep }) {
      await sleep(400)
      for (let n = 1; n <= 6; n++) {
        await sleep(n === 1 ? 500 : 900)
        set({ vt: n, ...(n === 4 ? { ciN: 1 } : n === 6 ? { ciN: 2 } : {}) })
      }
    },
  },
  {
    key: 'claims', duration: 11000,
    start: { panel: 'graph' },
    final: { vt: 0, claim: 'confirmed' },
    async run({ set, sleep, point, click, text }) {
      await sleep(400)
      set({ vt: 1 })
      await sleep(900)
      set({ vt: 2 })
      await sleep(1100)
      // The log is in; the terminal makes way for the check and the person's confirmation.
      set({ claim: 'checked', vt: 0 })
      await sleep(1600)
      await point('cl-confirm')
      await click(1)
      set({ claim: 'confirmed', toast: text.ui.clConfirmedToast })
    },
  },
  {
    key: 'aiuse', duration: 11500,
    start: { panel: 'submit', tab: 'export', aiu: true },
    final: text => ({ stmt: text.ui.stmt, copied: true }),
    async run({ set, sleep, type, point, click, text }) {
      await sleep(700)
      await type('stmt', text.ui.stmt, 18)
      await sleep(700)
      await point('ai-copy')
      await click(1)
      set({ copied: true, toast: text.ui.stmtCopied })
    },
  },
]

export const WINDOWS = {
  'research-flow': { base: POINTER, scenes: research },
  write: { base: PAPER, scenes: write },
  ai: { base: PAPER, scenes: ai },
  library: { base: LIBRARY, scenes: library },
  evidence: { base: { ...PAPER, panel: 'graph' }, scenes: evidence },
  verify: { base: VERIFY, scenes: verify },
  submit: { base: { ...PAPER, panel: 'submit' }, scenes: submit },
  local: { base: LOCAL, scenes: local },
}
