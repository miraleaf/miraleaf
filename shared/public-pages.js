// Only these pages are public. The bare address follows the reader's language.
// An explicit language is a stable, shareable URL, including on a first visit.
export const publicPages = {
  '/': {
    zh: { title: 'AI 协作 LaTeX 编辑器与在线论文写作', description: 'AI 协作 LaTeX 编辑器。在排版好的论文页面上与合作者实时编辑公式和表格，管理参考文献，逐条审阅 AI 修改建议，保留标准 LaTeX 源码。' },
    en: { title: 'Collaborative LaTeX Editor with AI', description: 'Write papers together in an online LaTeX editor. Edit equations and tables on the page, cite your library and review AI suggestions while keeping standard LaTeX source.' },
  },
  '/help/agents': {
    zh: { title: '通过 MCP 接入 Claude Code 和 Codex 写论文', description: '将自己的 AI Agent 接入 Miraleaf 项目，检索文献、添加引用、提出 LaTeX 修改建议并模拟审稿。' },
    en: { title: 'Connect Claude Code or Codex to LaTeX with MCP', description: 'Connect your own AI agent to a Miraleaf project. Find sources, add citations, propose LaTeX edits and run a simulated paper review.' },
  },
  '/demo': {
    zh: { title: '在线试写 LaTeX，无需登录', description: '在示例论文里改一个表格数字，看看 LaTeX 源码怎么变。也可以双击公式、修改正文，下载改好的 .tex 文件。' },
    en: { title: 'Try the LaTeX editor without signing up', description: 'Edit a table cell on the page and watch the LaTeX source change. Try a formula, rewrite a sentence and download your .tex file.' },
  },
}

export const isPublicPage = path => Object.hasOwn(publicPages, path)
export const explicitLanguage = lang => lang === 'zh' || lang === 'en' ? lang : ''
export const localizedPath = (path, lang) => explicitLanguage(lang) ? `${path}?lang=${lang}` : path
