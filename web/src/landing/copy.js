/**
 * The home page's own words, in both languages. Labels that the app itself shows (tab names,
 * buttons) come from the app's dictionaries through t(); what is here is the page's copy and the
 * text inside the demo windows that has no counterpart in the app.
 */
import { localizedPath, officialSubscriptionsPath, productCopy } from '../../../shared/public-pages.js'

const repository = 'https://github.com/miraleaf/miraleaf'
export const primaryShowcases = ['research-flow', 'library', 'write', 'ai']
export const extraShowcases = ['verify', 'submit', 'local', 'evidence']

export function projectSections(text) {
  return [
    { id: 'about', title: text.aboutTitle, body: text.aboutBody,
      links: [[text.repository, repository], [text.selfHost, repository + '/blob/main/docs/SELF_HOSTING.md']] },
    { id: 'join-us', title: text.joinTitle, body: text.joinBody,
      links: [[text.contribute, repository + '/blob/main/.github/CONTRIBUTING.md'], [text.issues, repository + '/issues']] },
  ]
}

export const copy = {
  zh: {
    menu: '菜单', features: '功能', subscriptions: '订阅', moreFeatures: '更多研究与投稿工具', agentGuide: 'MCP 指南', about: '关于', join: '加入我们',
    aboutTitle: '关于 Miraleaf',
    aboutBody: `${productCopy.zh.overview}${productCopy.zh.workflow}${productCopy.zh.mcp}`,
    selfHost: '自行部署', repository: '查看源码',
    joinTitle: '成为开源贡献者',
    joinBody: '第一次参与，可以从补充安装说明或添加 LaTeX 模板开始。想修复一个问题？在 GitHub 上挑一个 Issue，提交修复时附上能复现问题的测试。',
    contribute: '阅读贡献指南', issues: '浏览开放问题', discord: 'Discord 社区',
    eyebrow: '开源 · 可自托管 · AI 原生',
    h1a: '订阅新论文，', h1b: '从阅读到 LaTeX 协同写作。',
    sub: `${productCopy.zh.workflow}全流程支持 MCP 接入。`,
    research: {
      example: '示例', topic: '机器人触觉与滑移检测', question: '我想跟踪机器人如何用触觉判断物体滑移。', request: '每周五早上九点发给我。',
      weekly: '每周五', subscribed: '已订阅', brief: '12 月 18 日 · 本期简报', team: '机器人研究组',
      reason: '通过指尖的压力分布追踪接触区域变化，判断物体何时开始滑移。',
      draft: '抓取中的触觉反馈', stop: '。', related: '相关工作', statement: '接触区域的变化可以用来判断物体是否正在滑动',
      addition: '我们进一步考察不同材质下的触觉信号。', references: '参考文献',
    },
    start: '开始写作', signIn: '登录', loginCta: '登录 Miraleaf', desktop: '下载桌面端',
    demo: '交互示例', demoTitle: '改一下表格，看 LaTeX 怎么变。',
    demoHint: ['把表格中的 ', ' 改成 9.1，或者双击公式修改。'],
    demoEdited: '改动会在源码中高亮显示。试试双击公式，或下载 .tex。',
    demoNote: '示例数据为虚构。修改只在本页保留，离开前可下载源码。',
    resetDemo: '重置示例', liveSource: '实时源码', shareDemo: '复制原始示例链接',
    ctaH: '从关注的研究方向开始。', getStarted: '开始使用', footer: '文献订阅、管理与 LaTeX 协同写作',
    windows: {
      'research-flow': {
        nav: '订阅', label: '研究订阅', title: '从简报到引用',
        scenes: [
          ['创建订阅', '输入研究方向，确认来源和扫描时间。'],
          ['浏览简报', '按推送日查看新论文，筛出未读条目，打开感兴趣的摘要。'],
          ['阅读并收藏', '打开 PDF 原文，把相关论文存入文献库。'],
          ['协同写作', '从文献库插入引用，和合作者继续写同一份 LaTeX 论文。'],
        ],
        more: ['怎么打开论文原文？', '点击标题查看摘要。有公开版本时，点 PDF 或 HTML 在右侧阅读，从左侧列表切换论文。也可以打开本地 PDF。'],
        official: ['有哪些官方订阅可以关注？', '查看官方订阅目录', localizedPath(officialSubscriptionsPath, 'zh')],
      },
      write: {
        nav: '协同写作', label: 'LaTeX 协同写作', title: '与合作者直接在论文页面上写作',
        scenes: [
          ['实时协作', '合作者的光标和选区就在页面上，所有改动合并进同一份源码。'],
          ['公式就地改', '双击公式，改它的 LaTeX，页面上的结果随输入更新。'],
          ['表格直接改', '点进单元格就能输入，多选后一键加粗，不用去数 & 和 \\\\。'],
          ['建议模式', '切到“建议”，改动不写进文件，而是成为一条建议，由合作者逐处接受。'],
        ],
      },
      ai: {
        nav: 'AI 与 MCP', label: 'AI 与 MCP', title: '通过 MCP 接入自己的 AI 智能体',
        scenes: [
          ['接入你自己的 Agent', 'Claude Code、Codex 等外部 Agent 通过 MCP 接进项目，只要地址、在浏览器里授权；它接手你在面板里提的请求，改动同样是提议。'],
          ['选中，交给 Agent', '选中一句话交给 Agent，修改以差异形式出现，逐条接受或拒绝。'],
          ['评论交给 AI 处理', '合作者留下的评论可以直接交给 AI：它在评论里回复，并附上一处修改。'],
          ['投稿前先审一轮', '几位 AI 审稿人按会议的审稿表通读全文，给出评分，并指出问题在哪。'],
        ],
      },
      library: {
        nav: '文献', label: '文献', title: '从订阅发现，到读懂、比较和引用',
        scenes: [
          ['整理订阅论文', '在共享文献集中按标签搜索，打开论文查看题录和摘要。'],
          ['读论文，回到原文', '在 PDF 旁提问，点开回答中的页码或图号，回到对应证据。'],
          ['用 Agent 比较论文', '勾选多篇文献交给通过 MCP 接入的 Agent，逐篇核对带来源的比较结果。'],
          ['加入项目参考文献', '从文献详情把条目加入 LaTeX 项目的 .bib 文件，写作时直接引用。'],
        ],
      },
      evidence: {
        nav: '实验', label: '实验', title: '每个数字都能追到那次运行',
        scenes: [
          ['训练代码里记一笔', '几行 Python 就把一次运行连同指标、提交和数据版本记进项目。'],
          ['声明连到结果', '论文里的一句话连到表格、运行和提交，谁都能顺着查回去。'],
          ['数字对不上会提醒', '正文里的数字和记录的指标不一致，或者声明没有证据，都会被标出来。'],
        ],
      },
      verify: {
        nav: '核查', label: '核查', title: '每条引用、每个数字都经得起查',
        scenes: [
          ['核对参考文献', '每条 .bib 条目都去 Crossref、arXiv、DBLP 查出处；年份、作者对不上的，一键换成记录里的样子；查不到的标出来，由你确认。'],
          ['引用对照原文', '你的 Agent 读被引论文的原文，给出依据的那句话；撑不起正文说法的，变成评论交给作者。'],
          ['数字由你确认', '实验循环的日志整份导入，Agent 把每个数字对回运行，最后由你确认。'],
          ['AI 使用留痕', '每处 AI 修改都记在具体的 Agent 名下，投稿时一键生成 AI 使用声明。'],
        ],
      },
      submit: {
        nav: '投稿', label: '投稿', title: '从投稿检查到回复审稿人',
        scenes: [
          ['按期刊要求检查', '选好期刊，字数、图表、参考文献逐项核对，超限的一条点一下就定位到原文。'],
          ['逐条回复审稿意见', '粘贴决定信，自动拆成一条条意见。每条写回复、关联修改，也可以让 Agent 起草。'],
          ['标记稿和回复信', '桌面端生成标出每处改动的标记稿，回复信一键导出。'],
          ['导出 Word', '期刊或合作者要 Word 时，在浏览器里直接导出 .docx，公式、表格和参考文献仍可编辑。'],
        ],
      },
      local: {
        nav: '本地', label: '本地与开源', title: '在你的电脑上编译，数据留在你手里',
        scenes: [
          ['在本机编译', '桌面端用你电脑上的 TeX 编译，缺少的宏包自动补齐，不用排共享队列。'],
          ['PDF 共享给成员', '编译出的 PDF 上传给项目成员，只用浏览器的合作者也能预览和下载。'],
          ['自己部署', 'AGPL-3.0 开源，用 Docker 部署在自己的服务器上，论文和实验数据留在你手里。'],
        ],
      },
    },
    library: {
      filter: '滑移',
      tags: { slip: '滑移', grasping: '抓取', sensors: '传感器' },
      readHint: '就这篇论文提问…',
      readQuestion: '图里哪里能看出滑移即将发生？',
      readAnswer: '图 1 中，指尖接触区的压力中心在 t₁ 已向边缘移动，整个接触区到 t₂ 才出现滑动。',
      figure: '第 2 页 · 图 1',
      compareQuestion: '这两篇论文各用什么信号识别滑移？',
      compareAnswers: [
        ['跟踪指尖压力图上的压力中心位移。', '第 2 页 · 图 1'],
        ['检测触觉阵列的剪切信号突变。', '第 4 页 · 图 2'],
      ],
      compareConclusion: '两篇论文采用不同实验设置，无法直接比较准确率。',
    },
    ui: {
      audit: '核对', au_verified: '已核实', au_mismatch: '与记录不符', au_notfound: '查不到', auYear: '年份 2019 → 2017', useRecord: '用记录替换', confirm: '确认', auFixedToast: '已按 Crossref 的记录替换',
      ciSentence1: 'We mask 75% of the patches, as in ', ciSentence2: 'Attention-based encoders dominate few-shot vision ', ciSupported: '有原文支持', ciNot: '不支持', ciFound: 'quote found',
      ciQuote: '“recovery is most useful when three in four patches are hidden, so we mask 75% in every experiment”', ciNote: '这篇论文讲的是机器翻译，没有谈到小样本视觉。已作为评论交给作者。',
      loggedRuns: 'logged 24 runs: 9 kept, 15 dropped', clChecked: 'Agent 已核查 · 一致', clConfirmed: '已确认', clNote: '75.9 = results#7 的 acc_5shot；正文说法不强于结果。', dropped: '另有 15 次运行已丢弃或崩溃', clConfirmedToast: '已由你确认（针对现在的文字）',
      aiTitle: 'AI 使用', aiAgent: 'Claude Code 2.1.316 (claude-opus-5-5) · 接受 12 · 拒绝 3 · 约 310 字', aiStyles: ['会议 / 期刊', '指南 3.0', '中文期刊'], copy: '复制声明', stmtCopied: '声明已复制',
      stmt: '本文写作中使用了 Claude Code 2.1.316 (claude-opus-5-5)，用于文字修改与润色（涉及：Method、Experiments）和参考文献的查找与格式化。所有 AI 建议均经作者逐条审阅，作者对全文内容负责。',
      you: '你', outline: '大纲', synced: '已同步给 3 位成员', savedEq: '已写回 main.tex', savedCell: '单元格已保存',
      yourSuggestion: '你的建议', sugAccepted: 'Lin 已接受，写入 main.tex',
      prompt: '把这句话写得更紧凑', checks: '公式、数值、引用均未改动', accepted: '已接受', hunk: 'main.tex · 1 处修改',
      cmText: 'λ 取多少要写明。', letAi: '让 AI 处理', cmReply: '已补上 λ = 0.5，见这处修改。',
      prompt2: '补一句 λ 是怎么选的', connected: '已连接', taken: '已接手', outReply: '补了一句，说明 λ 在留出的类别上选定。',
      revStart: '开始一轮审稿', revReading: '阅读中', rating: '总评',
      reviewLines: ['方法 · 对齐项的权重缺少消融实验', '实验 · 10-shot 的结果只报告了一个随机种子', '写作 · 3.2 节的记号与图 2 不一致'],
      logged: '已记录', runLogged: '运行已记录，提交 a3f9c1e', records: '记录', claimTitle: '5-shot 准确率 75.9%',
      hintText: '声明引用了表 1，尚未关联', link: '关联', traced: '75.9 = acc_5shot · run-0412',
      mismatch: '数字不符', mismatchText: '正文 76.4，记录的 acc_5shot 是 75.9',
      kindArtifact: '结果', kindRun: '运行', kindCommit: '提交', kindDataset: '数据',
      tabChecks: '检查', tabRevision: '修回', tabExport: '导出', custom: '自定义',
      cAbstract: '摘要词数', cMain: '正文词数', cFigs: '图表', cRefs: '参考文献',
      letter: 'Reviewer 1: (1) Section 3.2 does not state the value of λ. (2) The 10-shot results in Table 1 use a single seed…',
      split: '拆成逐条意见', points: ['3.2 节没有说明 λ 的取值。', '表 1 的 10-shot 结果只用了一个随机种子。'],
      response: '已在 3.2 节写明 λ = 0.5。', respond: '回复…', progress: ['0/2 已答复', '1/2 已答复'],
      build: '生成', markedBanner: '标记稿 · 投稿版 → 现在 · 2 处改动', letterSaved: '回复信已导出 response-letter.docx',
      sourceZip: '源码 .zip', docxNote: '公式、表格、参考文献可在 Word 中编辑',
      compiled: '本机编译完成，2.8 秒', notBuilt: '尚未编译', pages: '9 页', sharing: '正在共享给成员…', shared: '已共享给 3 位成员',
      peer: 'Maya 的浏览器', pdfBy: 'Ada 编译 · 刚刚', download: '下载', downloaded: 'main.pdf 已下载', signInTitle: '登录 Miraleaf',
    },
  },
  en: {
    menu: 'Menu', features: 'Features', subscriptions: 'Subscriptions', moreFeatures: 'More research and submission tools', agentGuide: 'MCP guide', about: 'About', join: 'Join us', discord: 'Discord',
    aboutTitle: 'About Miraleaf',
    aboutBody: `${productCopy.en.overview} ${productCopy.en.workflow} ${productCopy.en.mcp}`,
    selfHost: 'Self-host Miraleaf', repository: 'View source',
    joinTitle: 'Become a contributor',
    joinBody: 'Start by clarifying a setup step or adding a LaTeX template. If you’re fixing a bug, include a test that reproduces it in your pull request.',
    contribute: 'Read the contributor guide', issues: 'Browse open issues',
    eyebrow: 'Open source · Self-hostable · AI-native',
    h1a: 'Follow new papers.', h1b: 'Cite them as you write.',
    sub: `${productCopy.en.workflow} Use your own AI agent through MCP.`,
    research: {
      example: 'Example', topic: 'Tactile slip detection', question: 'Follow papers on how robots detect slip by touch.', request: ' Send them every Friday at 9 am.',
      weekly: 'Fridays', subscribed: 'Subscribed', brief: 'Dec 18 · Weekly brief', team: 'Robotics group',
      reason: 'The paper tracks changes in the contact area from fingertip pressure maps to detect when an object starts to slip.',
      draft: 'Tactile Feedback in Grasping', stop: '.', related: 'Related work', statement: 'Changes in the contact area can reveal when an object starts to slip',
      addition: 'We study how these signals vary across materials.', references: 'References',
    },
    start: 'Start writing', signIn: 'Sign in', loginCta: 'Sign in to Miraleaf', desktop: 'Get the desktop app',
    demo: 'Interactive sample', demoTitle: 'Edit a cell. Watch the LaTeX change.',
    demoHint: ['Try changing ', ' to 9.1 in the table, or double-click the formula to edit it.'],
    demoEdited: 'Changed lines are highlighted. Double-click a formula or download the .tex file.',
    demoNote: 'Fictional data. Edits live in this tab only. Download the source before you leave.',
    resetDemo: 'Reset sample', liveSource: 'Live source', shareDemo: 'Copy original demo link',
    ctaH: 'Start with a topic you follow.', getStarted: 'Get started', footer: 'Paper subscriptions, reference management and collaborative LaTeX writing',
    windows: {
      'research-flow': {
        nav: 'Subscriptions', label: 'Research subscriptions', title: 'From brief to citation',
        scenes: [
          ['Create a subscription', 'Describe a topic and confirm the sources and schedule.'],
          ['Browse briefs', 'View new papers by delivery date, filter unread items and open an abstract.'],
          ['Read and save', 'Open the paper as a PDF and save it to your library.'],
          ['Write together', 'Insert a library citation and keep writing the same LaTeX paper with a co-author.'],
        ],
        more: ['How do I open the full paper?', 'Select a title to read its abstract. Open an available PDF or HTML version on the right and switch papers on the left. You can also open a local PDF.'],
        official: ['Which official subscriptions can I follow?', 'Browse official subscriptions', localizedPath(officialSubscriptionsPath, 'en')],
      },
      write: {
        nav: 'Writing', label: 'Collaborative LaTeX writing', title: 'Write together on the paper',
        scenes: [
          ['Live collaboration', 'Co-authors’ carets and selections are on the page, and every edit lands in one shared source.'],
          ['Formulas, in place', 'Double-click a formula and edit its LaTeX. The page updates as you type.'],
          ['Tables, directly', 'Click a cell and type, or select several and make them bold. No counting & and \\\\.'],
          ['Suggesting mode', 'Switch to Suggesting and your edits become a suggestion that a co-author accepts change by change.'],
        ],
      },
      ai: {
        nav: 'AI and MCP', label: 'AI and MCP', title: 'Connect your own AI agent through MCP',
        scenes: [
          ['Bring your own agent', 'Connect Claude Code, Codex or another agent over MCP with nothing but the address, approved in your browser. It picks up what you ask in the panel, and its edits are proposals too.'],
          ['Select, then ask', 'Hand a sentence to the agent. The change comes back as a diff you accept or reject.'],
          ['Let AI handle a comment', 'Hand a co-author’s comment to the agent. It replies in the thread and attaches an edit.'],
          ['A review before you submit', 'AI reviewers read the paper against the venue’s form, score it and point at what to fix.'],
        ],
      },
      library: {
        nav: 'Library', label: 'Library', title: 'From discovery to reading, comparison and citation',
        scenes: [
          ['Organize saved papers', 'Search a shared collection by tag and open a paper to see its record and abstract.'],
          ['Read and trace evidence', 'Ask about a PDF, then follow a page or figure citation back to the evidence.'],
          ['Compare papers with an agent', 'Select papers for an agent connected through MCP and check the sources for each finding.'],
          ['Add to project references', 'Add a paper to a LaTeX project’s .bib file from the library, ready to cite as you write.'],
        ],
      },
      evidence: {
        nav: 'Experiments', label: 'Experiments', title: 'Every number points back to its run',
        scenes: [
          ['Log runs from code', 'A few lines of Python record a run in the project, with its metrics, commit and dataset version.'],
          ['Link claims to results', 'A sentence in the paper links to its table, run and commit, so anyone can trace it back.'],
          ['Mismatches are flagged', 'A number that no longer matches the logged metric, or a claim without evidence, is flagged.'],
        ],
      },
      verify: {
        nav: 'Verify', label: 'Verify', title: 'Every reference and every number holds up',
        scenes: [
          ['Audit the references', 'Every .bib entry is looked up at Crossref, arXiv and DBLP. A wrong year or author is replaced from the record; what cannot be found is flagged for you to confirm.'],
          ['Citations against sources', 'Your agent reads the cited paper and quotes the passage the sentence rests on. A citation that does not hold becomes a comment for the authors.'],
          ['Numbers, confirmed by you', 'An experiment loop’s whole log goes in at once; the agent checks every number against its run, and you confirm.'],
          ['AI use on the record', 'Every AI edit is filed under the agent that made it, and the AI-use statement is drafted when you submit.'],
        ],
      },
      submit: {
        nav: 'Submission', label: 'Submission', title: 'From submission checks to the response letter',
        scenes: [
          ['Check against the journal', 'Pick a journal, and words, figures and references are checked. Click an issue to jump to it.'],
          ['Answer reviewers point by point', 'Paste the decision letter and it is split into points. Answer each, link the change, or let the agent draft.'],
          ['Marked manuscript and letter', 'The desktop app builds a manuscript with every change marked, and the response letter exports in one click.'],
          ['Export to Word', 'When a journal or co-author needs Word, export a .docx in the browser. Formulas, tables and references stay editable.'],
        ],
      },
      local: {
        nav: 'Local', label: 'Local and open', title: 'Built on your computer, kept in your hands',
        scenes: [
          ['Compile on your machine', 'The desktop app builds with the TeX on your computer and fetches missing packages. No shared queue.'],
          ['Share the PDF', 'The compiled PDF is uploaded for project members, so browser-only co-authors can preview and download it.'],
          ['Host it yourself', 'Open source under AGPL-3.0. Run it with Docker on your own server, and your papers and data stay with you.'],
        ],
      },
    },
    library: {
      filter: 'slip',
      tags: { slip: 'Slip', grasping: 'Grasping', sensors: 'Sensors' },
      readHint: 'Ask about this paper…',
      readQuestion: 'What in the figure shows that slip is about to start?',
      readAnswer: 'In Fig. 1, the center of pressure shifts toward the edge at t₁. The full contact patch starts sliding at t₂.',
      figure: 'p. 2 · Fig. 1',
      compareQuestion: 'What signal does each paper use to detect slip?',
      compareAnswers: [
        ['Tracks a shift in the center of pressure on fingertip pressure maps.', 'p. 2 · Fig. 1'],
        ['Detects abrupt changes in shear from a tactile sensor array.', 'p. 4 · Fig. 2'],
      ],
      compareConclusion: 'The papers use different experimental setups, so their accuracy cannot be compared directly.',
    },
    ui: {
      audit: 'Audit', au_verified: 'Verified', au_mismatch: 'Differs from record', au_notfound: 'Not found', auYear: 'year 2019 → 2017', useRecord: 'Use record', confirm: 'Confirm', auFixedToast: 'Replaced from the Crossref record',
      ciSentence1: 'We mask 75% of the patches, as in ', ciSentence2: 'Attention-based encoders dominate few-shot vision ', ciSupported: 'Supported', ciNot: 'Not supported', ciFound: 'quote found',
      ciQuote: '“recovery is most useful when three in four patches are hidden, so we mask 75% in every experiment”', ciNote: 'The paper is about machine translation; it says nothing about few-shot vision. Left as a comment for the authors.',
      loggedRuns: 'logged 24 runs: 9 kept, 15 dropped', clChecked: 'Checked by agent · consistent', clConfirmed: 'Confirmed', clNote: '75.9 = acc_5shot of results#7; the wording is no stronger than the results.', dropped: '15 more runs discarded or crashed', clConfirmedToast: 'Confirmed by you, for the text as it stands',
      aiTitle: 'AI use', aiAgent: 'Claude Code 2.1.316 (claude-opus-5-5) · 12 accepted · 3 rejected · about 310 words', aiStyles: ['Venue', 'Guide 3.0', 'CN journal'], copy: 'Copy statement', stmtCopied: 'Statement copied',
      stmt: 'The authors used Claude Code 2.1.316 (claude-opus-5-5) while preparing this paper, for editing and polishing the text (sections “Method” and “Experiments”) and finding and formatting references. Every suggestion was reviewed by an author; the authors take full responsibility for the content.',
      you: 'You', outline: 'Outline', synced: 'Synced to 3 members', savedEq: 'Written back to main.tex', savedCell: 'Cell saved',
      yourSuggestion: 'Your suggestion', sugAccepted: 'Accepted by Lin, written to main.tex',
      prompt: 'Tighten this sentence', checks: 'Formulas, numbers and citations unchanged', accepted: 'Accepted', hunk: 'main.tex · 1 change',
      cmText: 'Say what value λ takes.', letAi: 'Let AI handle it', cmReply: 'Added λ = 0.5. See the edit.',
      prompt2: 'Say how λ is chosen', connected: 'connected', taken: 'took it', outReply: 'Added a sentence: λ is chosen on held-out classes.',
      revStart: 'Start a review round', revReading: 'reading', rating: 'Rating',
      reviewLines: ['Method · no ablation of the alignment weight', 'Experiments · 10-shot results use a single seed', 'Writing · notation in §3.2 differs from Figure 2'],
      logged: 'logged', runLogged: 'Run logged at commit a3f9c1e', records: 'Records', claimTitle: '5-shot accuracy 75.9%',
      hintText: 'The claim refers to Table 1 but is not linked', link: 'Link', traced: '75.9 = acc_5shot · run-0412',
      mismatch: 'Number mismatch', mismatchText: 'The text says 76.4, the logged acc_5shot is 75.9',
      kindArtifact: 'Artifact', kindRun: 'Run', kindCommit: 'Commit', kindDataset: 'Dataset',
      tabChecks: 'Checks', tabRevision: 'Revision', tabExport: 'Export', custom: 'Custom',
      cAbstract: 'Abstract words', cMain: 'Main text words', cFigs: 'Figures + tables', cRefs: 'References',
      letter: 'Reviewer 1: (1) Section 3.2 does not state the value of λ. (2) The 10-shot results in Table 1 use a single seed…',
      split: 'Split into points', points: ['Section 3.2 does not state the value of λ.', 'The 10-shot results in Table 1 use a single seed.'],
      response: 'We now state λ = 0.5 in Section 3.2.', respond: 'Response…', progress: ['0/2 answered', '1/2 answered'],
      build: 'Build', markedBanner: 'Marked manuscript · submitted → now · 2 changes', letterSaved: 'Response letter exported as response-letter.docx',
      sourceZip: 'Source .zip', docxNote: 'Formulas, tables and references are editable in Word',
      compiled: 'Compiled on this computer in 2.8 s', notBuilt: 'Not compiled yet', pages: '9 pages', sharing: 'Sharing with members…', shared: 'Shared with 3 members',
      peer: 'Maya’s browser', pdfBy: 'Compiled by Ada · just now', download: 'Download', downloaded: 'main.pdf downloaded', signInTitle: 'Sign in to Miraleaf',
    },
  },
}
