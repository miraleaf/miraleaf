import { usage } from '../usage.js'
import { Modal } from './Modal.jsx'
import { AgentSetup, CodexLoginHelp } from './AgentSetup.jsx'
import { ConfirmAction } from './ConfirmAction.jsx'
import { RevokeDetails, TokenCreated } from './TokenDetails.jsx'
import { useEffect, useRef, useState } from 'react'
import { localizedPath } from '@shared/public-pages.js'
import { BookOpen, Check, Copy, FileText, KeyRound, Plug, Trash2, X } from 'lucide-react'
import { del, get, post, relativeTime } from '../api.js'
import { useI18n } from '../i18n.js'
import { bridge } from '../desktop.js'

const AGENTS = [['claude', 'Claude Code'], ['codex', 'Codex'], ['gemini', 'Gemini CLI'], ['mcp', 'MCP']]
const endpoint = (origin, projectId) => origin + (projectId ? '/api/sdk/projects/' + projectId + '/mcp' : '/api/sdk/mcp')

/**
 * What to paste where, for an agent and a way of connecting. `pdfs`: the
 * one-file client runs on the person's computer (a stdio MCP server), so the
 * agent can also search and read the library's PDFs there.
 */
export function connectSnippets({ agent, pdfs, origin, projectId, token, labels }) {
  const url = endpoint(origin, projectId)
  const fetchClient = { label: labels.terminal, code: `curl -fsSLO ${origin}/sdk/miraleaf.mjs` }
  const local = `MIRALEAF_URL=${origin} -e MIRALEAF_TOKEN=${token}`
  if (agent === 'gemini') {
    return pdfs
      ? [fetchClient, { label: labels.terminal, code: `gemini mcp add --scope user -e ${local} miraleaf node "$PWD/miraleaf.mjs" mcp` }]
      : [{ label: labels.terminal, code: `gemini mcp add --scope user --transport http --header "Authorization: Bearer ${token}" miraleaf ${url}` }]
  }
  if (agent === 'claude') {
    return pdfs
      ? [fetchClient, { label: labels.terminal, code: `claude mcp add miraleaf -e ${local} -- node "$PWD/miraleaf.mjs" mcp` }]
      : [{ label: labels.terminal, code: `claude mcp add --transport http miraleaf ${url} --header "Authorization: Bearer ${token}"` }]
  }
  if (agent === 'codex') {
    return pdfs
      ? [fetchClient, { label: labels.terminal, code: `codex mcp add miraleaf --env MIRALEAF_URL=${origin} --env MIRALEAF_TOKEN=${token} -- node "$PWD/miraleaf.mjs" mcp` }]
      : [{ label: '~/.codex/config.toml', code: `[mcp_servers.miraleaf]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${token}" }` }]
  }
  return pdfs
    ? [fetchClient, { label: 'stdio', code: `MIRALEAF_URL=${origin} MIRALEAF_TOKEN=${token} node miraleaf.mjs mcp` }]
    : [{ label: 'URL', code: url }, { label: 'Header', code: `Authorization: Bearer ${token}` }]
}

/** Connecting by the address alone: the agent asks for a token itself and the person approves it in the browser (OAuth). */
export function oauthSnippets({ agent, origin, projectId, labels }) {
  const url = endpoint(origin, projectId)
  if (agent === 'gemini') return [{ label: labels.terminal, code: `gemini mcp add --scope user --transport http miraleaf ${url}` }]
  if (agent === 'claude') return [{ label: labels.terminal, code: `claude mcp add --transport http miraleaf ${url}` }]
  if (agent === 'codex') return [{ label: labels.terminal, code: `codex mcp add miraleaf --url ${url}` }]
  return [{ label: 'URL (OAuth)', code: url }]
}

/** Connect an agent of the person's own (Claude Code, Codex, any MCP client) to this project: a token, and what to paste. */
export function ConnectAgent({ projectId, desktopDownload, builtinReady, participants = [], onClose }) {
  const { t, lang } = useI18n()
  const [agent, setAgent] = useState('claude')
  const [pdfs, setPdfs] = useState(false)
  const [fresh, setFresh] = useState(null)
  const [tokens, setTokens] = useState([])
  const [revoking, setRevoking] = useState(null)
  const loadVersion = useRef(0)
  const [copied, setCopied] = useState(-1)
  const [error, setError] = useState('')

  function load() {
    const version = ++loadVersion.current
    get('/api/tokens').then(list => {
      // 撤销前发出的轮询可能更晚返回，不能让旧列表覆盖新状态。
      if (version !== loadVersion.current) return
      setTokens(list.filter(token => projectId
        ? (token.scope === 'agent' && !token.projectId) || (token.projectId === projectId && ['agent', 'full'].includes(token.scope))
        : !token.projectId && ['agent', 'full'].includes(token.scope)))
    }).catch(() => {})
  }
  async function revoke() {
    await del(`/api/tokens/${revoking.id}`)
    setTokens(list => list.filter(token => token.id !== revoking.id))
    if (fresh?.id === revoking.id) setFresh(null)
    load()
  }
  // Last use includes discovery. Only the project's live queue listeners can take assignments.
  const listening = new Set(participants.map(agent => agent.id))
  function projectStatus(token) {
    if (listening.has(token.id)) return <strong>{t('agentReadyForTasks')}</strong>
    if (!token.lastUsed) return <>{t('agentAuthorized')} · {t('agentAwaitingAccess')}<div>{t('agentNotUsed')}</div></>
    // 普通访问只能证明连接成功过。只有服务端确认本项目的监听后才能指派。
    const recent = Date.now() - Date.parse(token.lastUsed) < 90_000
    return <>{t(recent ? 'agentConnected' : 'agentPreviouslyConnected')} · {t('agentAwaitingQueue')}
      <div>{t('agentLastUsed')} · {relativeTime(token.lastUsed, lang)}</div></>
  }
  useEffect(() => {
    load()
    usage('agent.setup','view')
    const timer = setInterval(load, 4000)
    return () => clearInterval(timer)
  }, [projectId])

  async function create() {
    setError('')
    try {
      setFresh(await post('/api/tokens', { name: AGENTS.find(([key]) => key === agent)[1], projectId, scope: 'agent' }))
      load()
    } catch (problem) { setError(problem.message) }
  }

  // Before a token is made: the address alone, for agents that sign in through the browser (not with local PDFs, which run a command).
  const snippets = fresh ? connectSnippets({ agent, pdfs, origin: location.origin, projectId, token: fresh.token, labels: { terminal: t('agentPasteTerminal') } })
    : pdfs ? [] : oauthSnippets({ agent, origin: location.origin, projectId, labels: { terminal: `${t('agentPasteTerminal')} · ${t('agentOAuth')}` } })
  return (
    <Modal label={t('connectAgent')} onClose={onClose}>
      <div className="modal connect-agent" onClick={event => event.stopPropagation()}>
        <div className="row gap-s">
          <Plug size={16} /><span className="strong grow">{t('connectAgent')}</span>
          <a className="ghost-link small" href={localizedPath('/help/agents', lang)} target="_blank" rel="noreferrer"><BookOpen size={13} /> {t('agentGuide')}</a>
          <button className="ghost tiny" aria-label={t('uxClose')} onClick={onClose}><X size={14} /></button>
        </div>
        {projectId && !bridge?.writing && <div className="small">
          {lang === 'zh' ? '在桌面端的写作助手菜单选择 Codex、Claude Code 或 Gemini CLI，即可在论文旁对话并添加实验文件夹。' :
            'Choose Codex, Claude Code or Gemini CLI in the desktop writing assistant menu to chat beside your paper and add experiment folders.'}
          {desktopDownload && <> <a className="link" href={desktopDownload} target="_blank" rel="noreferrer">{t('getDesktop')} ↗</a></>}
        </div>}
        {projectId && builtinReady && <div className="small">{t('agentSetupIntro')}</div>}
        <div className="muted small">{t(projectId ? 'agentAccessNote' : 'libAgentAccess')}</div>
        <div className="row gap wrap">
          <div className="segmented">
            {AGENTS.map(([key, label]) => <button key={key} className={agent === key ? 'on' : ''} onClick={() => { setAgent(key); setCopied(-1) }}>{label}</button>)}
          </div>
          <label className="check small"><input type="checkbox" checked={pdfs} onChange={event => { setPdfs(event.target.checked); setCopied(-1) }} /><FileText size={13} /> {t('agentLocalPdfs')}</label>
          <span className="grow" />
          {!fresh && <button className={projectId && !pdfs ? 'ghost small' : 'primary small'} onClick={create}>
            <KeyRound size={13} /> {t('agentNewToken')}
          </button>}
        </div>
        {error && <div className="error-box small">{error}</div>}
        {projectId ? <>
          <AgentSetup key={`${agent}-${pdfs}-${fresh?.id}-${lang}`} agent={agent} name={AGENTS.find(([key]) => key === agent)[1]}
            pdfs={pdfs} tokenMode={!!fresh} snippets={snippets} />
          <div className="agent-stages small">
            <strong>{t('agentConnectionStatus')}</strong>
            <span>{t('agentAuthorized')} → {t('agentConnected')} → {t('agentReadyForTasks')}</span>
          </div>
        </> : <>
          {snippets.map((snippet, index) => (
            <div key={`${agent}-${pdfs}-${index}`} className="connect-snippet">
              <span className="muted small">{snippet.label}</span>
              <pre>{snippet.code}</pre>
              <button className="ghost tiny" title={t('copy')} onClick={() => { navigator.clipboard?.writeText(snippet.code); setCopied(index) }}>{copied === index ? <Check size={13} /> : <Copy size={13} />}</button>
            </div>
          ))}
          {agent === 'codex' && !fresh && !pdfs && <CodexLoginHelp />}
          <div className="muted small">{t('libAgentSetup')}</div>
          <div className="connect-snippet">
            <pre>{t('libAgentListen')}</pre>
            <button className="ghost tiny" title={t('copy')} onClick={() => { navigator.clipboard?.writeText(t('libAgentListen')); setCopied(3) }}>{copied === 3 ? <Check size={13} /> : <Copy size={13} />}</button>
          </div>
        </>}
        {tokens.length > 0 && (
          <table className="mini-table">
            <tbody>
              {tokens.map(token => (
                <tr key={token.id}>
                  <td><span className={`status-dot ${listening.has(token.id) ? 'ok' : ''}`} /></td>
                  <td>{token.name} <span className="small muted">· {token.scope}</span>
                    {projectId && !token.projectId && <div className="small muted">{t('agentAccountWide')}</div>}
                    <div><TokenCreated token={token} /></div>
                  </td>
                  <td className="muted small">{projectId && token.scope === 'agent' ? projectStatus(token) : listening.has(token.id) ? t('agentListening')
                    : token.lastUsed ? `${t('agentLastUsed')} · ${relativeTime(token.lastUsed, lang)}` : t('agentNotUsed')}</td>
                  <td>{(!projectId || token.projectId) && <button className="ghost tiny danger" title={t('agentRevoke')} onClick={() => setRevoking(token)}><Trash2 size={13} /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {revoking && <ConfirmAction title={t('uxCancelToken')} detail={<RevokeDetails token={revoking} />}
          action={t('agentRevoke')} onConfirm={revoke} onClose={() => setRevoking(null)} />}
      </div>
    </Modal>
  )
}
