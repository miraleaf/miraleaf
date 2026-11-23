import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { HttpError } from '../model.mjs'
import { weigh } from './usage.mjs'

const PATCH = fileURLToPath(new URL('../../agent/miraleaf.cordis.yml', import.meta.url))

/** Is the DeepSeek Harness SDK installed and runnable on this Node? */
export async function dshAvailable(config) {
  if (!config.ai.nodeSupportsDsh) return { ok: false, reason: `DeepSeek Harness 需要 Node ≥ 24.9（当前 ${process.versions.node}）` }
  try {
    await import('@deepseek-ai/dsh-sdk-client')
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: `未安装 @deepseek-ai/dsh-sdk-client：${error.message}` }
  }
}

/**
 * DeepSeek Harness backend: one dsh `sdk-minimal` runtime per (project,
 * user), locked down by agent/miraleaf.cordis.yml and connected back to
 * Miraleaf's MCP endpoint with a grant scoped to that project and user.
 * Runtimes are reaped after `idleMinutes`; sessions persist in dshHome and
 * are resumed, so the conversation survives restarts.
 */
export function createDshBackend(config, { mcp, sql }) {
  const runtimes = new Map()
  // Runtimes being started: they hold a place among maxSessions before they are in `runtimes`.
  let starting = 0
  const sweeper = setInterval(sweep, 60_000)
  sweeper.unref()

  /** The runtime of a key, held for one turn (`active`) until run() lets it go. */
  async function runtime(key, options) {
    const existing = runtimes.get(key)
    if (existing) { existing.used = Date.now(); existing.active += 1; return existing }
    if (runtimes.size + starting >= config.ai.maxSessions) {
      // Room is made only by an idle runtime: a turn that is running is never cut off for someone else's.
      const idle = [...runtimes.entries()].filter(([, entry]) => !entry.active).sort((a, b) => a[1].used - b[1].used)[0]
      if (!idle) throw new HttpError(503, `Agent 会话已满（${config.ai.maxSessions} 个都在运行），请稍后再试 / every agent session is busy (${config.ai.maxSessions} running): try again in a minute`)
      // dispose() takes it out of `runtimes` at once; the harness closes in the background.
      dispose(idle[0]).catch(error => console.warn('[agent] close', error.message))
    }
    starting += 1
    try {
      const entry = await start(key, options)
      runtimes.set(key, entry)
      return entry
    } finally {
      starting -= 1
    }
  }

  async function start(key, { projectId, user, context, system, review, ephemeral }) {
    const { DeepSeekHarness } = await import('@deepseek-ai/dsh-sdk-client')
    const home = path.join(config.dataDir, 'dsh', user.id)
    const workspace = path.join(config.dataDir, 'dsh', 'workspaces', projectId)
    await fs.mkdir(home, { recursive: true, mode: 0o700 })
    await fs.mkdir(workspace, { recursive: true, mode: 0o700 })
    const token = mcp.grant({ projectId, user, context, review })
    const harness = new DeepSeekHarness({
      profile: 'sdk-minimal',
      dshHome: home,
      ...(config.ai.dshBin ? { dshBin: config.ai.dshBin } : {}),
      patches: [PATCH],
      cwd: workspace,
      processCwd: workspace,
      provider: 'deepseek-official',
      model: config.ai.model,
      maxTokens: config.ai.maxTokens,
      initializeTimeoutMs: 90_000,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        LANG: 'C.UTF-8',
        DEEPSEEK_API_KEY: config.ai.apiKey,
        DEEPSEEK_BASE_URL: config.ai.baseUrl,
        DSH_SYSTEM_PROMPT: system,
        MIRALEAF_MCP_URL: `http://127.0.0.1:${config.port}/mcp`,
        MIRALEAF_MCP_TOKEN: token,
      },
    })
    const entry = { harness, token, used: Date.now(), sessionId: null, active: 1 }
    // Reviewer runs are one-off sessions: they neither resume nor replace the user's conversation.
    const saved = ephemeral ? null : sql.get("SELECT session_id AS id FROM agent_sessions WHERE project_id=? AND user_id=? AND backend='dsh'", projectId, user.id)
    if (saved) {
      try {
        const session = await harness.resumeSession(saved.id)
        entry.sessionId = session.id ?? saved.id
      } catch (error) {
        console.warn('[agent] could not resume dsh session, starting fresh:', error.message)
      }
    }
    return entry
  }

  /**
   * Map dsh `session.event` notifications onto Miraleaf's agent events.
   * assistant/message carries text and tool-call blocks plus usage;
   * tool/result carries the MCP tool output.
   */
  function translate(notification, onEvent, state) {
    if (notification?.method !== 'session.event') return
    const event = notification.params?.event
    const data = event?.data ?? {}
    if (event?.type === 'assistant/message') {
      for (const block of data.message?.content ?? []) {
        if (block.type === 'text' && block.text?.trim()) onEvent({ type: 'text', text: block.text })
        if (block.type === 'tool-call') {
          let input = block.arguments
          try { input = typeof input === 'string' ? JSON.parse(input) : input } catch {}
          onEvent({ type: 'tool', id: block.id, name: String(block.name).replace(/^mcp__miraleaf__/, ''), input })
        }
      }
      const usage = data.usage
      if (usage) state.usage += weigh(usage, config.ai.weights)
    } else if (event?.type === 'tool/result') {
      const message = data.message ?? {}
      const text = (message.content ?? []).map(block => block?.text ?? '').join('')
      onEvent({ type: 'tool_result', id: message.toolCallId, ok: !message.isError, preview: text.slice(0, 600) })
    }
  }

  async function run({ key, projectId, user, system, prompt, context, onEvent, review, ephemeral, thread = null }) {
    if (!config.ai.apiKey) throw new Error('DEEPSEEK_API_KEY 未配置 / DEEPSEEK_API_KEY is not set')
    const entry = await runtime(key, { projectId, user, context, system, review, ephemeral })
    const state = { usage: 0 }
    let result
    try {
      mcp.grants.get(entry.token).context = context
      mcp.grants.get(entry.token).thread = thread
      result = await entry.harness.run(prompt, {
        ...(entry.sessionId ? { sessionId: entry.sessionId } : {}),
        onNotification: notification => {
          try { translate(notification, onEvent, state) } catch (error) { console.warn('[agent] notification', error.message) }
        },
      })
    } finally {
      // The turn is over: the runtime may be reaped when idle, or make room for another.
      entry.active -= 1
      entry.used = Date.now()
      if (ephemeral) await dispose(key).catch(() => {})
    }
    if (!entry.sessionId && !ephemeral) {
      entry.sessionId = result.sessionId
      sql.run(`INSERT INTO agent_sessions (project_id,user_id,backend,session_id,updated) VALUES (?,?,?,?,?)
        ON CONFLICT(project_id,user_id,backend) DO UPDATE SET session_id=excluded.session_id, updated=excluded.updated`,
      projectId, user.id, 'dsh', result.sessionId, new Date().toISOString())
    }
    if (result.finishReason === 'error') throw new Error(result.finalResponse || 'DeepSeek Harness 运行失败')
    return { text: result.finalResponse ?? '', usage: Math.ceil(state.usage) || Math.ceil((prompt.length + (result.finalResponse ?? '').length) / 3), raw: result }
  }

  async function dispose(key) {
    const entry = runtimes.get(key)
    if (!entry) return
    runtimes.delete(key)
    mcp.revoke(entry.token)
    try { await entry.harness.close() } catch (error) { console.warn('[agent] close', error.message) }
  }

  async function sweep() {
    for (const [key, entry] of runtimes) {
      if (!entry.active && Date.now() - entry.used > config.ai.idleMinutes * 60_000) await dispose(key)
    }
  }

  async function reset(key, { projectId, userId }) {
    await dispose(key)
    sql.run("DELETE FROM agent_sessions WHERE project_id=? AND user_id=? AND backend='dsh'", projectId, userId)
  }

  async function close() {
    clearInterval(sweeper)
    await Promise.all([...runtimes.keys()].map(dispose))
  }

  return { name: 'dsh', run, reset, close }
}
