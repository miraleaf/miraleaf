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
import { groupConnections } from '@shared/agent-connections.js'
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
export function ConnectAgent({ projectId, cli, desktopDownload, builtinReady, participants = [], onClose }) {
  const { t, lang } = useI18n()
  const L = (zh,en) => lang === 'zh' ? zh : en
  const [selected, setAgent] = useState('')
  const [external, setExternal] = useState(false)
  const [setup, setSetup] = useState(false)
  const [creating, setCreating] = useState(false)
  const [loaded, setLoaded] = useState('loading')
  const [pdfs, setPdfs] = useState(false)
  const [fresh, setFresh] = useState(null)
  const [tokens, setTokens] = useState([])
  const [revoking, setRevoking] = useState(null)
  const loadVersion = useRef(0)
  const [copied, setCopied] = useState(-1)
  const [error, setError] = useState('')

  function load() {
    const version = ++loadVersion.current
    get('/api/tokens'+(projectId ? '?connections='+encodeURIComponent(projectId) : '')).then(list => {
      // 撤销前发出的轮询可能更晚返回，不能让旧列表覆盖新状态。
      if (version !== loadVersion.current) return
      setLoaded('ready')
      setTokens(list.filter(token => projectId
        ? (token.scope === 'agent' && !token.projectId) || (token.projectId === projectId && ['agent', 'full'].includes(token.scope))
        : !token.projectId && ['agent', 'full'].includes(token.scope)))
    }).catch(() => { if (version === loadVersion.current) setLoaded('failed') })
  }
  async function revoke() {
    await del(`/api/tokens/${revoking.id}`)
    setTokens(list => list.filter(token => token.id !== revoking.id))
    if (fresh?.id === revoking.id) setFresh(null)
    load()
  }
  // Last use includes discovery. Only the project's live queue listeners can take assignments.
  const listening = new Set(participants.map(agent => agent.id))
  const groups = groupConnections(tokens, listening)
  const agent = selected || (cli ? 'codex' : 'claude')
  const name = AGENTS.find(([key]) => key === agent)[1]
  const local = projectId && cli && agent !== 'mcp'
  const showExternal = !local || external
  const matches = groups.filter(group=>group.family===agent).flatMap(group=>group.items)
  const configure = !projectId || !!fresh || setup || !matches.length
  function projectStatus(token) {
    const active = listening.has(token.id)
    const verification = token.verifiedAt ? L('连接已验证','Connection verified') : t('agentAuthorized')
    return <>{token.working || token.claimed ? <strong>{L('正在处理任务','Working')}</strong> : verification}
      {active ? <div><strong>{t('agentReadyForTasks')}</strong></div> : token.verifiedAt && <div>{L('未接收本项目任务','Not listening on this project')}</div>}
      <div>{token.lastUsed ? t('agentLastUsed')+' · '+relativeTime(token.lastUsed, lang) : t('agentNotUsed')}</div></>
  }
  function rows(items) {
    return <table className="mini-table"><tbody>
      {items.map(token => <tr key={token.id}>
        <td><span className={listening.has(token.id) ? 'status-dot ok' : 'status-dot'} /></td>
        <td>{token.name} <span className="small muted">· {token.scope}</span>
          {projectId && !token.projectId && <div className="small muted">{t('agentAccountWide')}</div>}
          <div><TokenCreated token={token} /></div>
        </td>
        <td className="muted small">{projectId ? projectStatus(token) : listening.has(token.id) ? t('agentListening')
          : token.lastUsed ? t('agentLastUsed')+' · '+relativeTime(token.lastUsed, lang) : t('agentNotUsed')}</td>
        <td>{(!projectId || token.projectId) && <button className="ghost tiny danger" title={t('agentRevoke')} onClick={() => setRevoking(token)}><Trash2 size={13} /></button>}</td>
      </tr>)}
    </tbody></table>
  }
  useEffect(() => {
    load()
    usage('agent.setup','view')
    const timer = setInterval(load, 4000)
    return () => clearInterval(timer)
  }, [projectId])

  async function create() {
    if (creating || loaded!=='ready') return
    setCreating(true)
    setError('')
    try {
      setFresh(await post('/api/tokens', { name: AGENTS.find(([key]) => key === agent)[1], projectId, scope: 'agent' }))
      load()
    } catch (problem) { setError(problem.message) } finally { setCreating(false) }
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
          {lang === 'zh' ? '在桌面端的 Agent 侧边栏点击「管理助手」，添加 Codex 等助手，即可在论文旁对话并共享实验文件夹。' :
            'Choose Manage assistants in the desktop Agent sidebar to add Codex or another assistant, chat beside your paper and share experiment folders.'}
          {desktopDownload && <> <a className="link" href={desktopDownload} target="_blank" rel="noreferrer">{t('getDesktop')} ↗</a></>}
        </div>}
        {projectId && builtinReady && <div className="small">{t('agentSetupIntro')}</div>}
        <div className="segmented agent-options">
          {AGENTS.map(([key, label]) => <button key={key} disabled={creating} aria-pressed={agent===key} className={agent === key ? 'on' : ''} onClick={() => {
            if (agent===key) return
            setAgent(key); setCopied(-1); setSetup(false); setError('')
          }}>{label}</button>)}
        </div>
        {local && <div className="agent-local">
          <div><strong>{L('在 Miraleaf 里与 ','Chat here with ')}{name}{L(' 对话','')}</strong>
            <div className="small">{L('使用本机登录，直接在论文旁连续提问和审阅改稿。无需配置 MCP。','Use your local sign-in to ask follow-ups and review changes beside your paper. No MCP setup needed.')}</div>
          </div>
          <button className="primary small" onClick={()=>{cli.choose(agent);onClose()}}>{L('打开聊天','Open chat')}</button>
        </div>}
        {local && <button className="ghost small" aria-expanded={external} onClick={()=>setExternal(!external)}>
          {external ? '▾ ' : '▸ '}{L('在外部助手中使用 Miraleaf 工具（MCP）','Use Miraleaf tools in an external assistant (MCP)')}
        </button>}
        {showExternal && <>
        {loaded==='failed' && <div role="alert" className="small">{L('无法检查已有授权。','Could not check existing access.')} <button className="link" onClick={load}>{L('重试','Retry')}</button></div>}
        {loaded==='loading' && <div role="status" className="muted small">{L('正在检查已有授权…','Checking existing access…')}</div>}
        {loaded==='ready' && <>
        {projectId && matches.length>0 && !fresh && <div className="agent-current small">
          <div><strong>{name}</strong> · {projectStatus(matches[0])}</div>
          <div>{L('已在当前设备配置过？直接使用下方示例，无需再次授权。','Already set up here? Use the example below. No need to authorize again.')}</div>
          <button className="link" aria-expanded={setup} onClick={()=>setSetup(!setup)}>{setup ? L('收起配置','Hide setup') : L('查看配置或添加其他设备','Show setup or add another device')}</button>
        </div>}
        {configure && <>
          <div className="muted small">{t(projectId ? 'agentAccessNote' : 'libAgentAccess')}</div>
          <div className="row gap wrap">
            <label className="check small"><input type="checkbox" checked={pdfs} onChange={event => { setPdfs(event.target.checked); setCopied(-1) }} /><FileText size={13} /> {t('agentLocalPdfs')}</label>
            <span className="grow" />
            {!fresh && <button disabled={creating} className={projectId && !pdfs ? 'ghost small' : 'primary small'} onClick={create}>
              <KeyRound size={13} /> {t('agentNewToken')}
            </button>}
          </div>
        </>}
        {error && <div className="error-box small">{error}</div>}
        {projectId ? <AgentSetup key={[agent,pdfs,fresh?.id,lang].join('-')} agent={agent} name={name}
            configure={configure} listening={matches.some(item=>listening.has(item.id))}
            pdfs={pdfs} tokenMode={!!fresh} snippets={snippets} /> : <>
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
        {tokens.length > 0 && (projectId ? <div className="agent-grants">
          <strong className="small">{t('agentConnectionStatus')}</strong>
          {groups.map(({key,items})=>items.length===1 ? <div key={key}>{rows(items)}</div> :
            <details key={key}><summary>{items[0].name} · {items.length} {L('份授权','grants')} · {items[0].scope}
              {!items[0].projectId && ' · '+t('agentAccountWide')}
              {items.some(token=>listening.has(token.id)) && ' · '+t('agentReadyForTasks')}</summary>
              {rows(items)}
            </details>)}
        </div> : rows(tokens))}
        </>}
        </>}
        {revoking && <ConfirmAction title={t('uxCancelToken')} detail={<RevokeDetails token={revoking} />}
          action={t('agentRevoke')} onConfirm={revoke} onClose={() => setRevoking(null)} />}
      </div>
    </Modal>
  )
}
