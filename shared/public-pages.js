export const productCopy = {
  zh: {
    overview: 'Miraleaf 是一个开源、可自托管的 AI 原生文献订阅、管理与 LaTeX 协同写作平台。',
    workflow: '创建主题订阅，追踪新论文，在文献库中阅读和管理文献，与合作者撰写 LaTeX 论文时直接插入引用。',
    mcp: '你也可以通过 MCP 让自己的 AI 智能体完成订阅、文献管理和协同写作流程。',
  },
  en: {
    overview: 'Miraleaf is an open-source, self-hostable, AI-native platform for paper subscriptions, reference management, and collaborative LaTeX writing.',
    workflow: 'Create topic subscriptions to follow new papers, read and organize them in your library, and insert citations directly as you write together in LaTeX.',
    mcp: 'Connect your own AI agent over MCP to work across subscriptions, your library, and LaTeX projects.',
  },
}

// Public pages are English unless the URL explicitly selects Chinese.
export const publicPages = {
  '/': {
    zh: { title: '文献订阅、管理与 LaTeX 协同写作', description: `${productCopy.zh.overview}订阅新论文、阅读和管理文献、在协同写作时直接引用。全流程支持 MCP 接入。` },
    en: { title: 'Paper Subscriptions, Reference Management and Collaborative LaTeX Writing', description: 'Open-source, self-hostable, AI-native. Subscribe to new papers, manage your library, and cite papers as you write LaTeX together. Connect via MCP.' },
  },
  '/help/agents': {
    zh: { title: '通过 MCP 接入 Claude Code 或 Codex', description: '将自己的 AI 智能体接入 Miraleaf，创建论文订阅、阅读和管理文献、添加引用并提出 LaTeX 修改建议。' },
    en: { title: 'Connect Claude Code or Codex to Miraleaf with MCP', description: 'Use your own AI agent to set up paper subscriptions, read and organize your library, add citations, and propose LaTeX edits.' },
  },
  '/demo': {
    zh: { title: 'LaTeX 交互示例', description: '在示例论文里改一个表格数字，看看 LaTeX 源码怎么变。也可以双击公式、修改正文，下载改好的 .tex 文件。' },
    en: { title: 'Interactive LaTeX sample', description: 'Edit a table cell on the page and watch the LaTeX source change. Try a formula, rewrite a sentence and download your .tex file.' },
  },
}

// 服务端直接生成的页面也在首屏显示语言图标。
export const languageGlobe = '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4" ry="10"/><path d="M2 12h20"/></svg>'
export const isPublicPage = path => Object.hasOwn(publicPages, path)
export const officialSubscriptionsPath = '/subscriptions/official'
export const subscriptionDirectoryPath = '/subscriptions/explore'
export const explicitLanguage = lang => lang === 'zh' || lang === 'en' ? lang : ''
export const localizedPath = (path, lang) => explicitLanguage(lang) ? `${path}?lang=${lang}` : path
export const isMiraleafHostedOrigin = origin => origin === 'https://miraleaf.org' || origin === 'https://miraleaf.lunemira.com'
// Hosted public pages default to English. Keep explicit language selection links intact.
export const canonicalPath = (origin, path, lang) =>
  isMiraleafHostedOrigin(origin) && isPublicPage(path) && lang === 'en' ? path : localizedPath(path, lang)
export const publicLanguage = lang => explicitLanguage(lang) || 'en'
export function shareImage(lang) {
  return lang === 'zh'
    ? { path: '/og.png', alt: '在 Miraleaf 阅读订阅论文并收藏到文献库', locale: 'zh_CN' }
    : { path: '/og-en.png', alt: 'Reading papers from a Miraleaf subscription and saving them to the library', locale: 'en_US' }
}

export const isAuthPage = path => /^\/(login|signup|reset-password)\/?$/.test(path)
export const isActivityPage = path => /^\/activities\/?$/.test(path)

// The featured feed and its paper previews are published in Chinese only.
export const showActivity = lang => lang === 'zh'

export const privacyLink = (href, lang) => lang === 'zh' && href?.endsWith('/privacy') ? href + '?lang=zh#zh' : href

// Leave custom installer URLs intact.
export const downloadLink = (href, lang) =>
  lang === 'zh' && href?.endsWith('/download/') ? localizedPath(href, lang) : href
