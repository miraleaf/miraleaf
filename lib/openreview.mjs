import { z } from 'zod'
import { HttpError, parse } from './model.mjs'
import { analyse } from '../shared/review-insights.js'
import { commandReader, firstFrom, placesOf, replaceCommands } from '../shared/texscan.js'

/**
 * Review insights from OpenReview's public API: find papers close to this
 * one, read their public reviews and decisions, and compare what reviewers
 * said about accepted and rejected submissions. Only venues that publish
 * reviews (ICLR, NeurIPS, TMLR, many workshops) can appear here.
 */

const unwrap = value => value && typeof value === 'object' && 'value' in value ? value.value : value
const text = value => { const raw = unwrap(value); return Array.isArray(raw) ? raw.join(', ') : raw == null ? '' : String(raw) }
const score = value => { const number = parseFloat(text(value)); return Number.isFinite(number) ? number : null }
const invitations = note => [...(note.invitations ?? []), ...(note.invitation ? [note.invitation] : [])]

export function decisionOf(venue, venueId, decisionText) {
  const all = `${decisionText ?? ''} | ${venue ?? ''} | ${venueId ?? ''}`.toLowerCase()
  if (/withdraw|desk[ _-]?reject/.test(all)) return 'withdrawn'
  if (decisionText) return /accept|oral|spotlight|poster|notable/.test(decisionText.toLowerCase()) ? 'accepted' : /reject/.test(decisionText.toLowerCase()) ? 'rejected' : 'unknown'
  if (/reject|^ ?\| submitted to/.test(all) || /^submitted to/i.test(venue ?? '')) return 'rejected'
  if (/accept|oral|spotlight|poster|notable|\b(iclr|neurips|icml|tmlr|colm|acl|emnlp)\b.*\b20\d\d\b/.test(`${venue ?? ''}`.toLowerCase()) && !/under review|submitted/i.test(venue ?? '')) return 'accepted'
  return 'unknown'
}

function paperOf(note) {
  const content = note.content ?? {}
  const venue = text(content.venue)
  const venueId = text(content.venueid)
  return {
    id: note.forum ?? note.id, title: text(content.title).trim(), abstract: text(content.abstract).trim(), venue, venueId,
    keywords: text(content.keywords), decision: decisionOf(venue, venueId), url: `https://openreview.net/forum?id=${note.forum ?? note.id}`,
  }
}

function reviewOf(note) {
  const content = note.content ?? {}
  const strengths = text(content.strengths) || text(content.strength) || text(content.strengths_and_weaknesses) || text(content.strength_and_weaknesses) || text(content.main_review) || text(content.review)
  const weaknesses = text(content.weaknesses) || text(content.weakness) || text(content.limitations) || text(content.strengths_and_weaknesses) || text(content.strength_and_weaknesses) || text(content.main_review) || text(content.review)
  return {
    rating: score(content.rating ?? content.recommendation ?? content.overall_recommendation ?? content.overall_assessment ?? content.score),
    presentation: score(content.presentation ?? content.clarity), soundness: score(content.soundness), contribution: score(content.contribution),
    confidence: score(content.confidence), summary: text(content.summary).slice(0, 2000), strengths: strengths.slice(0, 6000), weaknesses: weaknesses.slice(0, 6000),
    questions: text(content.questions).slice(0, 3000),
  }
}

const STOP = new Set('a an the of for and or to in on with by from via is are be as at we our this that these those using use used based towards toward into can it its their new novel approach method methods paper study large model models learning deep neural network networks data analysis results show propose proposed'.split(' '))

/** What stands between the first `open` and the `close` after it, or null (looked up, not looked for from every opening). */
function delimited(source, open, close) {
  const start = source.indexOf(open)
  const stop = start < 0 ? -1 : source.indexOf(close, start + open.length)
  return stop < 0 ? null : source.slice(start + open.length, stop)
}

/** Title and abstract of the project's paper, de-TeXed. */
export function paperIdentity(texts) {
  const group = (source, command) => {
    // The first \title[…]{ … } (read by shared/texscan.js: expressions with [ … ] and { … } in them cost the square of a text of unclosed ones).
    const at = commandReader(source, new RegExp(`\\\\${command}\\s*(?=[[{])`), { optional: 1, spaced: true })(0)?.index ?? -1
    if (at < 0) return ''
    let index = source.indexOf('{', at)
    let depth = 0
    const start = index + 1
    for (; index < source.length; index += 1) {
      if (source[index] === '\\') { index += 1; continue }
      if (source[index] === '{') depth += 1
      else if (source[index] === '}' && --depth === 0) return source.slice(start, index)
    }
    return ''
  }
  // A command with the [ … ] that follows it, if one does and closes.
  const commandsDropped = value => {
    const closes = placesOf(value, ']')
    const command = /\\[a-zA-Z]+\*?/g
    let out = ''
    let from = 0
    for (let match; (match = command.exec(value));) {
      let end = match.index + match[0].length
      if (value[end] === '[') { const close = firstFrom(closes, end + 1); if (close >= 0) end = close + 1 }
      out += `${value.slice(from, match.index)} `
      from = command.lastIndex = end
    }
    return out + value.slice(from)
  }
  const plain = value => commandsDropped(replaceCommands(value.replace(/(^|[^\\])%.*$/gm, '$1'), /\\(?:cite[a-z]*|ref|label|footnote|thanks)\*?(?=[[{])/g, {}, ' ')).replace(/[{}$~]/g, ' ').replace(/\\\\|\\./g, ' ').replace(/\s+/g, ' ').trim()
  let title = ''
  let abstract = ''
  for (const source of texts) {
    title ||= plain(group(source, 'title'))
    abstract ||= plain(delimited(source, '\\begin{abstract}', '\\end{abstract}') ?? group(source, 'abstract'))
  }
  return { title, abstract }
}

export function keyTerms(title, abstract, limit = 6) {
  const weight = new Map()
  const add = (words, value) => { for (const word of words) if (word.length > 3 && !STOP.has(word)) weight.set(word, (weight.get(word) ?? 0) + value) }
  add(title.toLowerCase().match(/[a-z][a-z-]+/g) ?? [], 3)
  add(abstract.toLowerCase().match(/[a-z][a-z-]+/g) ?? [], 1)
  return [...weight].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([word]) => word)
}

const CHALLENGE = 'OpenReview 现在要求匿名 API 请求通过人机验证；请在服务器上配置 OPENREVIEW_USERNAME 和 OPENREVIEW_PASSWORD（一个 OpenReview 账号）后重试 / OpenReview now challenges anonymous API requests; set OPENREVIEW_USERNAME and OPENREVIEW_PASSWORD (an OpenReview account) on the server and retry'

export function createInsights({ config, sql, docs, projects, bus }) {
  const hosts = config.openreviewUrl ? [config.openreviewUrl] : ['https://api2.openreview.net', 'https://api.openreview.net']
  const running = new Map()

  // OpenReview challenges anonymous API calls (ChallengeRequiredError); signed-in calls are exempt.
  const tokens = new Map()
  async function token(host, fresh = false) {
    if (!config.openreviewLogin) return null
    if (fresh) tokens.delete(host)
    if (!tokens.has(host)) {
      tokens.set(host, (async () => {
        const response = await fetch(`${host}/login`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(config.openreviewLogin), signal: AbortSignal.timeout(20_000) })
        const data = await response.json().catch(() => ({}))
        if (!response.ok || !data.token) throw new HttpError(502, `OpenReview 登录失败 / OpenReview sign-in failed (${response.status}${data.name ? ` ${data.name}` : ''}): 检查 OPENREVIEW_USERNAME / OPENREVIEW_PASSWORD`)
        return data.token
      })())
      tokens.get(host).catch(() => tokens.delete(host))
    }
    return tokens.get(host)
  }

  async function api(host, path, ttlHours = 24 * 7) {
    const key = `${host}${path}`
    const cached = sql.get('SELECT data, fetched FROM web_cache WHERE key=?', key)
    if (cached && Date.now() - cached.fetched < ttlHours * 3600_000) return JSON.parse(cached.data)
    let response
    let body = ''
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const bearer = await token(host, attempt > 0 && response?.status !== 429)
      response = await fetch(key, { headers: { accept: 'application/json', 'user-agent': 'Miraleaf/0.1 (+https://github.com/miraleaf/miraleaf)', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, signal: AbortSignal.timeout(20_000) })
      if (response.ok) break
      body = await response.text()
      if (response.status === 429) { await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1))); continue }
      // An expired token: sign in again once. Anything else is final.
      if (!(bearer && (response.status === 401 || /TokenExpired|ChallengeRequired/.test(body)) && attempt === 0)) break
    }
    if (!response.ok) {
      if (/ChallengeRequired/.test(body)) throw new HttpError(502, CHALLENGE)
      throw new HttpError(502, `OpenReview ${response.status} for ${path.slice(0, 80)}: ${body.slice(0, 160)}`)
    }
    const data = await response.json()
    sql.run('INSERT INTO web_cache (key,data,fetched) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data, fetched=excluded.fetched', key, JSON.stringify(data), Date.now())
    return data
  }

  async function search(term, limit = 25) {
    const found = new Map()
    const errors = []
    for (const host of hosts) {
      try {
        const data = await api(host, `/notes/search?term=${encodeURIComponent(term)}&type=terms&content=all&source=forum&group=all&limit=${limit}&offset=0`, 24)
        for (const note of data.notes ?? []) {
          const paper = { ...paperOf(note), host }
          if (paper.title && !found.has(paper.id)) found.set(paper.id, paper)
        }
      } catch (error) { errors.push(error.message) }
    }
    if (!found.size && errors.length === hosts.length) throw new HttpError(502, errors[0])
    return [...found.values()]
  }

  async function forum(paper) {
    const data = await api(paper.host ?? hosts[0], `/notes?forum=${encodeURIComponent(paper.id)}&limit=1000`)
    const notes = data.notes ?? []
    const kind = (note, name) => invitations(note).some(invitation => new RegExp(`/-/${name}$`, 'i').test(invitation))
    const submission = notes.find(note => note.id === paper.id)
    const base = submission ? { ...paper, ...paperOf(submission), host: paper.host } : paper
    const decisionNote = notes.find(note => kind(note, 'Decision') || kind(note, 'Acceptance_Decision'))
    const decisionText = decisionNote ? text(decisionNote.content?.decision ?? decisionNote.content?.recommendation) : ''
    const meta = notes.find(note => kind(note, 'Meta_Review') || kind(note, 'Metareview'))
    return {
      ...base,
      decision: decisionOf(base.venue, base.venueId, decisionText),
      decisionText,
      metareview: meta ? text(meta.content?.metareview ?? meta.content?.summary ?? meta.content?.justification_for_why_not_higher_score).slice(0, 3000) : '',
      reviews: notes.filter(note => kind(note, 'Official_Review') || kind(note, 'Review')).map(reviewOf).filter(review => review.strengths || review.weaknesses),
    }
  }

  function identity(projectId) {
    const main = sql.get('SELECT main FROM projects WHERE id=?', projectId)?.main
    const files = projects.listFiles(projectId).filter(file => file.type === 'text' && file.path.endsWith('.tex'))
    files.sort((a, b) => (b.path === main) - (a.path === main))
    return paperIdentity(files.filter(file => file.path === main || !/deprecated|old|backup/i.test(file.path)).map(file => docs.text(file.id)))
  }

  function latest(projectId) {
    const row = sql.get('SELECT status, data, updated FROM insights WHERE project_id=?', projectId)
    const own = identity(projectId)
    const suggested = keyTerms(own.title, own.abstract).join(' ')
    if (!row) return { status: 'none', suggested, own: { title: own.title } }
    const stale = row.status === 'running' && !running.has(projectId)
    return { status: stale ? 'error' : row.status, updated: row.updated, suggested, ...JSON.parse(row.data), ...(stale ? { error: 'interrupted by a server restart' } : {}) }
  }

  const save = (projectId, status, data) => {
    sql.run('INSERT INTO insights (project_id,status,data,updated) VALUES (?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET status=excluded.status, data=excluded.data, updated=excluded.updated',
      projectId, status, JSON.stringify(data), new Date().toISOString())
    bus.emit(projectId, { type: 'insights' })
  }

  const startInput = z.object({ queries: z.array(z.string().trim().min(2).max(200)).min(1).max(4).optional(), limit: z.number().int().min(4).max(60).default(30) })

  /** Start (or restart) the analysis in the background; progress is polled with latest(). */
  function start(projectId, user, input) {
    const { queries: given, limit } = parse(startInput, input ?? {})
    if (running.has(projectId)) return latest(projectId)
    const own = identity(projectId)
    const terms = keyTerms(own.title, own.abstract)
    const queries = given ?? [own.title, terms.slice(0, 4).join(' '), terms.slice(0, 2).concat(terms.slice(4, 6)).join(' ')].filter(query => query && query.length > 3)
    if (!queries.length) throw new HttpError(400, '找不到论文标题或摘要，请填写检索词 / no title or abstract found: enter search terms')
    const state = { queries, progress: { done: 0, total: 0, stage: 'search' }, own: { title: own.title } }
    save(projectId, 'running', state)
    const job = (async () => {
      const candidates = new Map()
      const errors = []
      for (const query of queries) {
        try { for (const paper of await search(query, 25)) if (!candidates.has(paper.id) && paper.title.toLowerCase() !== own.title.toLowerCase()) candidates.set(paper.id, paper) }
        catch (error) { errors.push(error.message) }
      }
      if (!candidates.size) throw new Error(errors[0] ?? 'OpenReview 没有返回相关论文 / OpenReview returned no related papers')
      // Decided papers first; undecided ones may still turn out to have a decision note.
      const ordered = [...candidates.values()].sort((a, b) => (b.decision !== 'unknown') - (a.decision !== 'unknown')).slice(0, limit)
      state.progress = { done: 0, total: ordered.length, stage: 'reviews' }
      save(projectId, 'running', state)
      const papers = []
      let cursor = 0
      await Promise.all(Array.from({ length: 3 }, async () => {
        while (cursor < ordered.length) {
          const paper = ordered[cursor++]
          try { papers.push(await forum(paper)) } catch (error) { errors.push(error.message) }
          state.progress.done += 1
          if (state.progress.done % 3 === 0) save(projectId, 'running', state)
        }
      }))
      if (!papers.length && errors.length) throw new Error(errors.find(message => message === CHALLENGE) ?? errors[0])
      const usable = papers.filter(paper => paper.reviews.length && (paper.decision === 'accepted' || paper.decision === 'rejected'))
      const report = analyse(usable, own)
      const venues = {}
      for (const paper of usable) { const name = (paper.venue || paper.venueId).replace(/\s*(poster|oral|spotlight|notable.*|submitted to)\s*/gi, ' ').trim() || 'unknown'; venues[name] = (venues[name] ?? 0) + 1 }
      save(projectId, 'done', {
        queries, own: { title: own.title }, report, venues,
        scanned: { found: candidates.size, fetched: papers.length, withReviews: usable.length, skipped: papers.length - usable.length },
        errors: errors.slice(0, 5),
        // Kept server-side for the agent: full review text of the sample.
        sample: usable.map(paper => ({ id: paper.id, title: paper.title, venue: paper.venue, decision: paper.decision, decisionText: paper.decisionText, url: paper.url, abstract: paper.abstract.slice(0, 1800), metareview: paper.metareview, reviews: paper.reviews })),
      })
    })().catch(error => save(projectId, 'error', { ...state, error: error.message })).finally(() => running.delete(projectId))
    running.set(projectId, job)
    return latest(projectId)
  }

  /** The report without the bulky review sample (for the browser). */
  function summary(projectId) {
    const { sample, ...rest } = latest(projectId)
    return rest
  }

  function paper(projectId, forumId) {
    return latest(projectId).sample?.find(item => item.id === forumId) ?? null
  }

  return { start, latest, summary, paper, search, forum, wait: projectId => running.get(projectId) ?? Promise.resolve() }
}
