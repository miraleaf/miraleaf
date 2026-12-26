import { z } from 'zod'
import { externalMessage, recordMessages } from '../agent/ai-transcript.mjs'
import { parse } from '../model.mjs'
import { createAiUse, escapeHtml as esc, recordHtml } from '../aiuse.mjs'
import { diffStats } from '../../shared/paper-collab.js'

/** A page made from a project's texts is handed over as a file to keep, never shown on this site. */
export function sendPage(res, html, filename) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`)
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'")
  res.send(html)
}

/**
 * A project's record of AI use (lib/aiuse.mjs) for its members: what agents
 * did and what was accepted, by agent, kind of work and section; drafts of the
 * AI-use statement in the forms venues, journals and graduate schools ask for;
 * what the authors add to it; and the record handed over as one page — as it
 * is, with what a thesis has to carry, or with what a venue asks for when it
 * wants to see how AI was used.
 */
export function mountAiUse(app, { config, sql, docs, projects, signedIn, fullScope, project }) {
  const aiUse = createAiUse(sql)
  const site = String(config?.publicUrl ?? '').replace(/\/$/, '')

  app.get('/api/projects/:projectId/ai-use', signedIn, fullScope, project(), (req, res) => res.json(aiUse.summary(req.project.id)))
  const transcript = z.object({ messages: z.array(externalMessage.extend({ client: z.string().trim().min(1).max(80) }).strict()).min(1).max(500) })
  app.post('/api/projects/:projectId/ai-use/import', signedIn, fullScope, project('editor'), (req, res) => {
    const { messages } = parse(transcript, req.body)
    res.json(recordMessages(sql, req.project.id, req.user.id, {}, messages, 'import'))
  })
  const draft = z.object({ style: z.enum(['venue', 'guide', 'journal', 'thesis']).default('venue'), language: z.enum(['en', 'zh']).default('en') })
  app.get('/api/projects/:projectId/ai-use/statement', signedIn, fullScope, project(), (req, res) => {
    const { text, notes } = aiUse.statement(req.project.id, { ...parse(draft, req.query), site })
    res.json({ text, notes })
  })

  /** What the authors add to the record, the tools it is asked of, the footnotes by section and the checkpoints. */
  function disclosure(projectId) {
    const added = aiUse.meta(projectId)
    const tools = aiUse.summary(projectId).agents.filter(agent => agent.accepted || agent.comments || agent.uses || agent.proposed)
      .map(agent => ({ key: agent.key, label: agent.label, builtin: agent.kind === 'builtin', url: added.tools[agent.key]?.url ?? '', params: added.tools[agent.key]?.params ?? '' }))
    return { tools, elsewhere: added.elsewhere, footnotes: aiUse.footnotes(projectId), checkpoints: checkpoints(projectId) }
  }
  app.get('/api/projects/:projectId/ai-use/disclosure', signedIn, fullScope, project(), (req, res) => res.json(disclosure(req.project.id)))
  const fields = z.object({
    tools: z.record(z.string().max(300), z.object({ url: z.string().max(300).default(''), params: z.string().max(600).default('') })).optional(),
    elsewhere: z.string().max(4000).optional(),
  })
  app.put('/api/projects/:projectId/ai-use/disclosure', signedIn, fullScope, project('editor'), (req, res) => {
    aiUse.disclose(req.project.id, parse(fields, req.body))
    res.json(disclosure(req.project.id))
  })

  /* ----------------------- checkpoints and what lies between them ----------------------- */

  /** The versions kept before the first AI change and after the latest one, where they still exist. */
  function checkpoints(projectId) {
    const kept = aiUse.meta(projectId).checkpoints
    const version = entry => {
      const row = entry?.id && sql.get('SELECT id, label, created FROM versions WHERE id=? AND project_id=?', entry.id, projectId)
      return row ? { id: row.id, at: row.created, ...(entry.words ? { words: entry.words } : {}) } : null
    }
    return { pre: version(kept.pre), post: version(kept.post), missed: Boolean(kept.missed) }
  }
  /** The text files of a version (or of the project as it stands, without one): path → text. */
  function textsOf(projectId, versionId) {
    const out = new Map()
    if (versionId) for (const file of projects.versionFiles(projectId, versionId)) { if (file.type === 'text') out.set(file.path, () => projects.versionText(file.hash)) }
    else for (const file of projects.currentFiles(projectId)) { if (file.type === 'text') out.set(file.path, () => docs.text(file.id)) }
    return out
  }
  /** Lines added and taken out, file by file, between two states of the project. */
  function between(projectId, from, to) {
    const before = textsOf(projectId, from)
    const after = textsOf(projectId, to)
    const rows = []
    for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
      const [old, now] = [before.get(path)?.() ?? null, after.get(path)?.() ?? null]
      if (old === now) continue
      const stats = diffStats(old ?? '', now ?? '')
      rows.push({ path, status: old === null ? 'added' : now === null ? 'deleted' : 'modified', added: stats.added, removed: stats.removed })
    }
    return rows
  }

  /* --------------------------------- the pages --------------------------------- */

  const table = (head, rows) => `<table><tr>${head.map(cell => `<th>${esc(cell)}</th>`).join('')}</tr>${rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</table>`
  const part = text => `<h2 class="part">${esc(text)}</h2>`
  const day = value => String(value ?? '').replace('T', ' ').slice(0, 16)

  /** What a graduate thesis has to carry: the statement, the footnotes, the material from before, and where each rule is answered. */
  function thesisLead(projectId, record) {
    // Only aggregate messages visible to the person exporting this copy.
    const groups = new Map()
    for (const entry of record.entries) {
      if (!entry.source) continue
      const key = JSON.stringify([entry.tool, entry.usage, entry.path, entry.section])
      const group = groups.get(key) ?? { ...entry, asked: 0, answered: 0, turns: new Map() }
      group[entry.action]++
      if (entry.turnId) {
        const roles = group.turns.get(entry.turnId) ?? new Set()
        roles.add(entry.action)
        group.turns.set(entry.turnId, roles)
      }
      groups.set(key, group)
    }
    const external = [...groups.values()].map(group => {
      const missing = [...group.turns.values()].filter(roles => roles.size < 2).length
      return [group.tool, group.usage || '待核对', [group.path, group.section].filter(Boolean).join(' · ') || '待核对',
        group.asked, group.answered, missing ? `${missing} 轮仅有单侧记录` : group.asked !== group.answered ? '数量不一致' : '请核对原文']
    })
    const { text, notes } = aiUse.statement(projectId, { style: 'thesis', site })
    const marks = aiUse.footnotes(projectId)
    const kept = checkpoints(projectId)
    const before = kept.pre ? `AI 修改前的整篇论文保存为版本“AI 修改前”（${day(kept.pre.at)} UTC），可在项目的“历史”中查看和比对；每一条 AI 修改之前的原文见下面过程记录里各条的“原文”。`
      : kept.missed ? '这个项目在 Miraleaf 开始保存“AI 修改前”版本之前就已采纳过 AI 修改，所以没有那个版本；每一条 AI 修改之前的原文仍见下面过程记录里各条的“原文”。'
        : '还没有采纳过 AI 修改，所以没有“AI 修改前”的版本。'
    return [
      part('一、人工智能使用声明'),
      text ? `<div class="statement">${esc(text)}</div>` : `<p class="todo">${esc('还没有可写入声明的 AI 修改、评论或核查记录。')}</p>`,
      // What is still the candidate's to do; not what this page already is, nor what its seventh item already says.
      ...notes.filter(note => !/可导出材料备查|在别处（本地编辑器、聊天窗口）的使用请自行补充/.test(note)).map(note => `<p class="todo">${esc(`待办：${note}`)}</p>`),
      ...(external.length ? [
        '<h3>本人外部 AI 问答</h3><p>以下按工具、用途及范围汇总。问答数量不能证明记录完整或内容已被采纳。请对照下方原文核实用途、范围和正文脚注。</p>',
        table(['工具', '用途', '范围', '提示词', '生成内容', '核对提示'], external),
      ] : []),
      part('二、按章节的脚注'),
      marks.length ? `<p class="small">${esc('采纳过 AI 修改的章节各一条，可放在该章节标题之后。')}</p>${table(['章节', '脚注文字', 'LaTeX'], marks.map(mark => [mark.section, mark.text, mark.latex]))}`
        : `<p class="small">${esc('没有采纳过 AI 修改的章节。')}</p>`,
      part('三、使用前的材料'),
      `<p>${esc(before)}</p>`,
      part('四、各项要求在本材料中的位置'),
      table(['要求', '在哪里'], [
        ['声明：工具名称、版本号、官方网址、具体用途、具体环节、参数设置、验证过程（《规范研究生学位论文与实践成果中人工智能工具使用指南》第七条）', '第一部分，一至六项'],
        ['全面、如实披露（含在别处的使用）', '第一部分第七项，由本人填写'],
        ['答辩质询时可追溯或可验证的依据（同指南第八条）', '过程记录：每一条有时间、工具、操作人、文件和章节'],
        ['保留提示词和生成内容的全过程记录', '过程记录中的“提示词”“生成内容”“原文 / 改为”'],
        ['保留输入 AI 工具的重要原始材料', '过程记录中的“提示词”和“选中的文字”'],
        ['以脚注标识使用情况', '第二部分'],
        ['保留使用工具之前的材料', '第三部分，以及过程记录中各条的“原文”'],
        ['使用工具、使用方式、具体用途的说明（放在论文附录）', '第一部分第三项'],
      ]),
      `<p class="small">${esc('各校细则不同：以上是常见要求与本材料的对应，是否满足本校的格式，以本校规定为准。')}</p>`,
    ].join('\n')
  }

  /** What a venue asks for when it wants to see how AI was used: three states of the paper and what lies between them. */
  function dossierLead(projectId, language) {
    const zh = language === 'zh'
    const { text, notes } = aiUse.statement(projectId, { style: 'venue', language })
    const kept = checkpoints(projectId)
    const totals = aiUse.summary(projectId).totals
    const accepted = sql.all("SELECT created, words FROM ai_use WHERE project_id=? AND action='accepted' ORDER BY created", projectId)
    const until = kept.post ? accepted.filter(row => row.created <= kept.post.at) : []
    const after = kept.post ? accepted.filter(row => row.created > kept.post.at) : []
    const sum = rows => rows.reduce((total, row) => total + (row.words || 0), 0)
    const link = `${site}/project/${projectId}`
    const lines = rows => rows.length ? table(zh ? ['文件', '变化', '增加的行', '删去的行'] : ['File', 'Change', 'Lines added', 'Lines removed'], rows.map(row => [row.path, zh ? { added: '新增', deleted: '删除', modified: '修改' }[row.status] : row.status, row.added, row.removed]))
      : `<p class="small">${esc(zh ? '没有文字变化。' : 'No text changed.')}</p>`
    const out = [
      part(zh ? '一、AI 使用声明' : '1. AI-use statement'),
      text ? `<div class="statement">${esc(text)}</div>` : `<p class="todo">${esc(zh ? '还没有可写入声明的记录。' : 'Nothing recorded to state yet.')}</p>`,
      ...notes.map(note => `<p class="todo">${esc(`${zh ? '待办：' : 'To do: '}${note}`)}</p>`),
      part(zh ? '二、三个检查点' : '2. The three checkpoints'),
      table(zh ? ['检查点', '是什么', '时间（UTC）'] : ['Checkpoint', 'What it is', 'Time (UTC)'], [
        [zh ? '(1) AI 之前' : '(1) Pre-AI', kept.pre ? (zh ? '第一次采纳 AI 修改之前的项目，版本“AI 修改前”' : 'The project before the first AI change was taken into it: version “before the first AI edit”') : (zh ? (kept.missed ? '没有：这个项目在开始保存该版本之前已采纳过 AI 修改' : '没有：还没有采纳过 AI 修改') : (kept.missed ? 'None: AI changes were taken into this project before such versions were kept' : 'None: no AI change has been taken yet')), kept.pre ? day(kept.pre.at) : '—'],
        [zh ? '(2) AI 之后' : '(2) Post-AI', kept.post ? (zh ? '采纳最近一次 AI 修改之后的项目，版本“AI 修改之后”：其后的改动都是作者自己的' : 'The project right after the latest AI change was taken: version “after the latest AI edit”. What changed since is the authors\' own') : (zh ? '没有' : 'None'), kept.post ? day(kept.post.at) : '—'],
        [zh ? '(3) 终稿' : '(3) Final', zh ? '导出本材料时的项目' : 'The project as it stood when this page was made', day(new Date().toISOString())],
      ]),
      `<p>${esc(zh ? `在线版本及其历史：${link}（“历史”面板列出这些版本，可逐个比对和恢复）。审查者要查看，由项目所有者在“分享”里把对方加为只读成员。` : `The online version with its history: ${link} (the History panel lists these versions; each can be compared and restored). For reviewers to look, the project's owner adds them as viewers under Share.`)}</p>`,
    ]
    if (kept.pre && kept.post) {
      out.push(part(zh ? '三、从 (1) 到 (2)：AI 修改期间' : '3. From (1) to (2): the span of the AI edits'),
        `<p>${esc(zh ? `这段时间采纳 AI 修改 ${until.length} 次，约 ${sum(until)} 字（每一条的原文和改后文字见下面的过程记录）。两个版本之间全部文字变化，含作者自己的修改：` : `AI changes accepted in this span: ${until.length}, about ${sum(until)} words in all (the text before and after each is in the record below). Every change of text between the two versions, the authors' own included:`)}</p>`,
        lines(between(projectId, kept.pre.id, kept.post.id)),
        part(zh ? '四、从 (2) 到 (3)：其后的修改' : '4. From (2) to (3): the edits after'),
        // (2) is kept anew at every AI change taken, so none follows it — but for a project whose version was kept by an earlier rule.
        `<p>${esc(after.length ? (zh ? `(2) 之后又采纳 AI 修改 ${after.length} 次，约 ${sum(after)} 字；其余变化是作者自己的修改：` : `AI changes accepted after (2): ${after.length}, about ${sum(after)} words in all; the rest of the change is the authors' own:`)
          : (zh ? '(2) 之后没有再采纳 AI 修改，以下变化都是作者自己的修改：' : 'No AI change was accepted after (2): what changed since is the authors\' own.'))}</p>`,
        lines(between(projectId, kept.post.id, null)))
    }
    out.push(part(zh ? '五、需要作者自己写的' : '5. Left for the authors to write'),
      `<p>${esc(zh ? `说明 AI 修改没有带来 (1) 中没有的实质内容，以及终稿经作者核实：这是判断，本材料只给出依据——全部 ${totals.accepted} 次被采纳的 AI 修改各自的原文和改后文字，以及 ${totals.rejected} 次被拒绝的。` : `The analysis that the AI edits brought no substantive content that was not in (1), and that the final paper was verified by its authors: that is a judgement, and this page only gives its grounds — the text before and after every AI change accepted (${totals.accepted}) and rejected (${totals.rejected}).`)}</p>`,
      `<p class="small">${esc(zh ? '会议是否接受这种形式的材料，由会议决定。' : 'Whether a venue takes material in this form is the venue\'s to say.')}</p>`)
    return out.join('\n')
  }

  // The process record: what was asked, answered, proposed, accepted and rejected, in order. As data, or as one page
  // to keep or print (`format=html`): as it is, with what a thesis has to carry (`kind=thesis`), or with what a
  // venue asks for (`kind=dossier`). A member's own questions and answers are in it; the others' are only counted.
  const form = z.object({ format: z.enum(['json', 'html']).default('json'), kind: z.enum(['record', 'thesis', 'dossier']).default('record'), language: z.enum(['en', 'zh']).default('en') })
  app.get('/api/projects/:projectId/ai-use/record', signedIn, fullScope, project(), (req, res) => {
    const { format, kind, language } = parse(form, req.query)
    const record = aiUse.record(req.project.id, req.user)
    if (format === 'json') return res.json({ ...record, checkpoints: checkpoints(req.project.id) })
    const zh = kind === 'thesis' || language === 'zh'
    const page = {
      record: { title: '', lead: '', file: 'AI use record' },
      thesis: { title: '学位论文人工智能使用材料', lead: kind === 'thesis' ? thesisLead(req.project.id, record) : '', file: '学位论文人工智能使用材料' },
      dossier: { title: zh ? 'AI 使用审查材料' : 'Material for a review of AI use', lead: kind === 'dossier' ? dossierLead(req.project.id, zh ? 'zh' : 'en') : '', file: zh ? 'AI 使用审查材料' : 'AI use dossier' },
    }[kind]
    sendPage(res, recordHtml(record, { project: req.project.name, reader: req.user.name, language: zh ? 'zh' : 'en', title: page.title, lead: page.lead }), `${req.project.name} - ${page.file}.html`)
  })
}
