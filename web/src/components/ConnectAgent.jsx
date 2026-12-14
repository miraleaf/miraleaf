import { Modal } from './Modal.jsx'
import { useEffect, useState } from 'react'
import { BookOpen, Check, Copy, FileText, KeyRound, Plug, Trash2, X } from 'lucide-react'
import { del, get, post, relativeTime } from '../api.js'
import { useI18n } from '../i18n.js'

const AGENTS = [['claude', 'Claude Code'], ['codex', 'Codex'], ['mcp', 'MCP']]

/**
 * What to paste where, for an agent and a way of connecting. `pdfs`: the
 * one-file client runs on the person's computer (a stdio MCP server), so the
 * agent can also search and read the library's PDFs there.
 */
export function connectSnippets({ agent, pdfs, origin, projectId, token, labels }) {
  const url = `${origin}/api/sdk/projects/${projectId}/mcp`
  const fetchClient = { label: labels.terminal, code: `curl -fsSLO ${origin}/sdk/miraleaf.mjs` }
  const local = `MIRALEAF_URL=${origin} -e MIRALEAF_TOKEN=${token}`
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
  const url = `${origin}/api/sdk/projects/${projectId}/mcp`
  if (agent === 'claude') return [{ label: labels.terminal, code: `claude mcp add --transport http miraleaf ${url}` }]
  if (agent === 'codex') return [{ label: labels.terminal, code: `codex mcp add miraleaf --url ${url}\ncodex mcp login miraleaf` }]
  return [{ label: 'URL (OAuth)', code: url }]
}

/** Connect an agent of the person's own (Claude Code, Codex, any MCP client) to this project: a token, and what to paste. */
export function ConnectAgent({ projectId, onClose }) {
  const { t, lang } = useI18n()
  const [agent, setAgent] = useState('claude')
  const [pdfs, setPdfs] = useState(false)
  const [fresh, setFresh] = useState(null)
  const [tokens, setTokens] = useState([])
  const [copied, setCopied] = useState(-1)
  const [error, setError] = useState('')

  const load = () => get('/api/tokens').then(list => setTokens(list.filter(token => token.projectId === projectId && ['agent', 'full'].includes(token.scope)))).catch(() => {})
  // A token shows as connected once the agent has called with it.
  useEffect(() => {
    load()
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
          <a className="ghost-link small" href="/help/agents" target="_blank" rel="noreferrer"><BookOpen size={13} /> {t('agentGuide')}</a>
          <button className="ghost tiny" aria-label={t('uxClose')} onClick={onClose}><X size={14} /></button>
        </div>
        <div className="row gap wrap">
          <div className="segmented">
            {AGENTS.map(([key, label]) => <button key={key} className={agent === key ? 'on' : ''} onClick={() => { setAgent(key); setCopied(-1) }}>{label}</button>)}
          </div>
          <label className="check small"><input type="checkbox" checked={pdfs} onChange={event => { setPdfs(event.target.checked); setCopied(-1) }} /><FileText size={13} /> {t('agentLocalPdfs')}</label>
          <span className="grow" />
          {!fresh && <button className="primary small" onClick={create}><KeyRound size={13} /> {t('agentNewToken')}</button>}
        </div>
        {error && <div className="error-box small">{error}</div>}
        {snippets.map((snippet, index) => (
          <div key={`${agent}-${pdfs}-${index}`} className="connect-snippet">
            <span className="muted small">{snippet.label}</span>
            <pre>{snippet.code}</pre>
            <button className="ghost tiny" title={t('copy')} onClick={() => { navigator.clipboard?.writeText(snippet.code); setCopied(index) }}>{copied === index ? <Check size={13} /> : <Copy size={13} />}</button>
          </div>
        ))}
        {tokens.length > 0 && (
          <table className="mini-table">
            <tbody>
              {tokens.map(token => (
                <tr key={token.id}>
                  <td><span className={`status-dot ${token.lastUsed ? 'ok' : ''}`} /></td>
                  <td>{token.name}</td>
                  <td className="muted small">{token.lastUsed ? `${t('agentConnected')} · ${relativeTime(token.lastUsed, lang)}` : t('agentNotUsed')}</td>
                  <td><button className="ghost tiny danger" title={t('agentRevoke')} onClick={async () => { await del(`/api/tokens/${token.id}`); if (fresh?.id === token.id) setFresh(null); load() }}><Trash2 size={13} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Modal>
  )
}
