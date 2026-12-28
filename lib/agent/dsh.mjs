import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { secureSystem } from './security.mjs'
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
export function createDshBackend(config, { mcp, sql, Harness = null }) {
  const runtimes = new Map()
  // Runtimes being started: they hold a place among maxSessions before they are in `runtimes`; per person too.
  let starting = 0
  const startingFor = new Map()
  /** Runtimes a person's turns hold right now: running ones and ones being started. */
  const heldBy = userId => [...runtimes.values()].filter(entry => entry.userId === userId && entry.active).length + (startingFor.get(userId) ?? 0)
  const sweeper = setInterval(sweep, 60_000)
  sweeper.unref()

  /** The runtime of a key, held for one turn (`active`) until run() lets it go. */
  async function runtime(key, options) {
    const existing = runtimes.get(key)
    if (existing) { existing.used = Date.now(); existing.active += 1; return existing }
    const userId = options.user.id
    const perUser = config.ai.maxSessionsPerUser || Infinity
    if (heldBy(userId) >= perUser) throw new HttpError(429, `你已有 ${perUser} 个 Agent 会话在运行，请等其中一个结束 / you already have ${perUser} agent sessions running: wait for one to finish`)
    if (runtimes.size + starting >= config.ai.maxSessions) {
      // Room is made only by an idle runtime: a turn that is running is never cut off for someone else's.
      const idle = [...runtimes.entries()].filter(([, entry]) => !entry.active).sort((a, b) => a[1].used - b[1].used)[0]
      if (!idle) throw new HttpError(503, `Agent 会话已满（${config.ai.maxSessions} 个都在运行），请稍后再试 / every agent session is busy (${config.ai.maxSessions} running): try again in a minute`)
      // dispose() takes it out of `runtimes` at once; the harness closes in the background.
      dispose(idle[0]).catch(error => console.warn('[agent] close', error.message))
    }
    starting += 1
    startingFor.set(userId, (startingFor.get(userId) ?? 0) + 1)
    try {
      const entry = await start(key, options)
      entry.userId = userId
      runtimes.set(key, entry)
      return entry
    } finally {
      starting -= 1
      startingFor.set(userId, startingFor.get(userId) - 1)
      if (!startingFor.get(userId)) startingFor.delete(userId)
    }
  }

  async function start(key, { projectId, user, context, system, review, ephemeral }) {
    // `Harness` stands in for the SDK in tests, where Node may be too old to run it.
    const DeepSeekHarness = Harness ?? (await import('@deepseek-ai/dsh-sdk-client')).DeepSeekHarness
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
        // 直接加载镜像里的原生模块，避免复制到禁止执行的 /tmp 再加载。
        NARB_DISABLE_NATIVE_CACHE: '1',
        DEEPSEEK_API_KEY: config.ai.apiKey,
        DEEPSEEK_BASE_URL: config.ai.baseUrl,
        DSH_SYSTEM_PROMPT: secureSystem(system),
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
   * tool/result carries the MCP tool output; compaction/summary the usage of
   * the call that summarised the conversation.
   */
  function translate(notification, onEvent, state) {
    if (notification?.method !== 'session.event') return
    const event = notification.params?.event
    const data = event?.data ?? {}
    if (event?.type === 'assistant/message') {
      let calls = 0
      for (const block of data.message?.content ?? []) {
        if (block.type === 'text' && block.text?.trim()) onEvent({ type: 'text', text: block.text })
        if (block.type === 'tool-call') {
          calls += 1
          let input = block.arguments
          try { input = typeof input === 'string' ? JSON.parse(input) : input } catch {}
          onEvent({ type: 'tool', id: block.id, name: String(block.name).replace(/^mcp__miraleaf__/, ''), input })
        }
      }
      // A step without tool calls ends the turn: there is nothing left to stop.
      if (data.usage) count(state, data.usage, calls > 0)
    } else if (event?.type === 'compaction/summary') {
      if (data.usage) count(state, data.usage, true)
    } else if (event?.type === 'assistant/attempt') {
      // A call that left no message (failed, retried, cut off) was still made: its usage when the stream got that far,
      // otherwise what it streamed, as output at about three characters a token.
      const records = data.stream ?? []
      const usage = records.find(record => record.type === 'chunk' && record.chunk?.type === 'usage')?.chunk.usage
      const streamed = records.reduce((sum, record) => sum + [...(record.texts ?? []), ...(record.args ?? [])].join('').length, 0)
      if (usage) count(state, usage, false)
      else if (streamed) count(state, { outputTokens: Math.ceil(streamed / 3) }, false)
    } else if (event?.type === 'tool/result') {
      const message = data.message ?? {}
      const text = (message.content ?? []).map(block => block?.text ?? '').join('')
      onEvent({ type: 'tool_result', id: message.toolCallId, ok: !message.isError, preview: text.slice(0, 600) })
    }
  }

  /**
   * Count one model call: `meter` is told its weighted cost as it is reported
   * (so a turn that fails or is cleared half way has still counted it), and
   * when it answers false the runtime is closed, which ends the turn there —
   * dsh has no call that stops a turn and keeps the process.
   */
  function count(state, usage, stoppable) {
    const cost = weigh(usage, config.ai.weights)
    state.usage += cost
    if (state.meter?.(cost) === false && stoppable && !state.stopped) {
      state.stopped = true
      dispose(state.key).catch(error => console.warn('[agent] close', error.message))
    }
  }

  async function run({ key, projectId, user, system, prompt, context, ctx, onEvent, review, ephemeral, thread = null, meter = null }) {
    if (!config.ai.apiKey) throw new Error('DEEPSEEK_API_KEY 未配置 / DEEPSEEK_API_KEY is not set')
    const entry = await runtime(key, { projectId, user, context, system, review, ephemeral })
    const state = { usage: 0, key, meter, stopped: false }
    let result
    try {
      mcp.grants.get(entry.token).active = true
      mcp.grants.get(entry.token).expires = Date.now() + 30 * 60_000
      mcp.grants.get(entry.token).context = context
      mcp.grants.get(entry.token).thread = thread
      mcp.grants.get(entry.token).editSelection = ctx?.editSelection
      mcp.grants.get(entry.token).readPage = ctx?.readPage
      mcp.grants.get(entry.token).githubTurn = ctx?.githubTurn
      result = await entry.harness.run(prompt, {
        ...(entry.sessionId ? { sessionId: entry.sessionId } : {}),
        onNotification: notification => {
          try { translate(notification, onEvent, state) } catch (error) { console.warn('[agent] notification', error.message) }
        },
      })
    } catch (error) {
      // Closed because the meter said stop: the turn ends here, not as a failure.
      if (!state.stopped) throw error
    } finally {
      // The turn is over: the runtime may be reaped when idle, or make room for another.
      entry.active -= 1
      const grant = mcp.grants.get(entry.token)
      if (grant) { grant.active = false; delete grant.editSelection; delete grant.readPage; delete grant.githubTurn }
      entry.used = Date.now()
      if (ephemeral) await dispose(key).catch(() => {})
    }
    if (!result) return { text: '', usage: Math.ceil(state.usage), stopped: true }
    if (!entry.sessionId && !ephemeral) {
      entry.sessionId = result.sessionId
      sql.run(`INSERT INTO agent_sessions (project_id,user_id,backend,session_id,updated) VALUES (?,?,?,?,?)
        ON CONFLICT(project_id,user_id,backend) DO UPDATE SET session_id=excluded.session_id, updated=excluded.updated`,
      projectId, user.id, 'dsh', result.sessionId, new Date().toISOString())
    }
    if (result.finishReason === 'error') throw new Error(result.finalResponse || 'DeepSeek Harness 运行失败')
    return { text: result.finalResponse ?? '', usage: Math.ceil(state.usage) || Math.ceil((prompt.length + (result.finalResponse ?? '').length) / 3), stopped: state.stopped, raw: result }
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
