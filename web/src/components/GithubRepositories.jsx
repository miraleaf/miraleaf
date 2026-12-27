import { useEffect, useRef, useState } from 'react'
import { Check, ExternalLink, GitBranch, Github, LockKeyhole, Plus, RefreshCw, X } from 'lucide-react'
import { del, get, patch, post } from '../api.js'
import { useI18n } from '../i18n.js'
import { Modal } from './Modal.jsx'
import { ConnectAgent } from './ConnectAgent.jsx'
import { ConfirmAction } from './ConfirmAction.jsx'
import './github.css'

const empty = { agents: [], builtin: false }
const tokenUrl = 'https://github.com/settings/personal-access-tokens/new?name=Miraleaf&contents=read'
const labels = lang => (zh, en) => lang === 'zh' ? zh : en

export function GithubAccount({ account, onDisconnect }) {
  const { lang } = useI18n()
  const L = labels(lang)
  const [confirm, setConfirm] = useState(false)
  if (!account) return null
  return <div className="row wrap gap-s gh-account">
    <Github size={15}/><span className="grow">@{account.login}</span>
    <button type="button" className="ghost small" onClick={() => setConfirm(true)}>{L('断开 GitHub', 'Disconnect GitHub')}</button>
    {confirm && <ConfirmAction title={L('断开 GitHub 账号？', 'Disconnect this GitHub account?')}
      detail={L('将删除此账号在所有论文项目中的 GitHub App 绑定和本地凭据。用细粒度令牌绑定的仓库不受影响。', 'This removes your GitHub App credentials and App bindings across all papers. Fine-grained token bindings are kept.')}
      action={L('断开连接', 'Disconnect')} onClose={() => setConfirm(false)}
      onConfirm={async () => { await del('/api/github/account'); await onDisconnect() }} />}
  </div>
}

function Picker({ root, onSelect, repo, L }) {
  const [accounts, setAccounts] = useState([])
  const [installation, setInstallation] = useState('')
  const [pages, setPages] = useState(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [moreBusy, setMoreBusy] = useState(false)
  useEffect(() => {
    let current = true
    async function load() {
      const all = []
      for (let page = 1; current; page++) {
        const data = await get(root + '/installations?page=' + page)
        all.push(...data.items)
        if (!data.more) break
      }
      if (current) { setAccounts(all); setInstallation(all[0]?.id || ''); setPages(all.length ? null : { items: [] }) }
    }
    setError('')
    load().catch(e => { if (current) setError(e.message) })
    return () => { current = false }
  }, [root, refresh])
  const items = async (account, page) => {
    const data = await get(root + '/repositories?installation=' + account + '&page=' + page)
    return { ...data, page, items: data.items.map(item => ({ ...item, installation: account, page })) }
  }
  useEffect(() => {
    if (!installation) return
    let current = true
    setPages(null)
    setError('')
    items(installation, 1).then(data => { if (current) setPages(data) }).catch(e => { if (current) setError(e.message) })
    return () => { current = false }
  }, [installation])
  async function more() {
    setMoreBusy(true)
    setError('')
    try {
      const next = await items(installation, pages.page + 1)
      setPages({ ...next, items: [...pages.items, ...next.items] })
    } catch (e) { setError(e.message) } finally { setMoreBusy(false) }
  }
  const visible = pages?.items?.filter(i => i.name.toLowerCase().includes(filter.toLowerCase().trim())) || []
  return <div className="gh-stack">
    <div className="row gap-s wrap">
      {accounts.length > 0 && <select disabled={moreBusy} aria-label={L('个人或组织', 'Account or organization')} value={installation}
        onChange={e => { onSelect(null); setFilter(''); setInstallation(Number(e.target.value)) }}>
        {accounts.map(i => <option key={i.id} value={i.id}>{i.login}</option>)}
      </select>}
      <input className="grow" type="search" value={filter} placeholder={L('筛选仓库', 'Filter repositories')}
        aria-label={L('筛选仓库', 'Filter repositories')} onChange={e => { setFilter(e.target.value); onSelect(null) }}/>
      <button type="button" disabled={moreBusy} aria-label={L('刷新仓库', 'Refresh repositories')}
        onClick={() => { onSelect(null); setPages(null); setInstallation(''); setFilter(''); setRefresh(n => n + 1) }}><RefreshCw size={14}/></button>
    </div>
    {error && <span role="alert" className="error-box">{error}</span>}
    {!error && !pages && <span role="status">{L('正在读取仓库…', 'Loading repositories…')}</span>}
    {pages && <div className="gh-options">
      {visible.map(item => <label key={item.id} className="gh-choice">
        <input type="radio" name="repository" checked={repo?.id === item.id} onChange={() => onSelect(item)}/>
        <span className="grow">{item.name}</span>
        {item.private && <span className="row gap-s muted small"><LockKeyhole size={12}/>{L('私有', 'Private')}</span>}
      </label>)}
      {!visible.length && <div className="muted small pad">{L('未找到仓库。可在 GitHub 添加仓库权限后刷新。', 'No matches. Grant repository access on GitHub and refresh.')}</div>}
      {pages.more && <button type="button" className="ghost small" disabled={moreBusy} onClick={more}>{L('加载更多', 'Load more')}</button>}
    </div>}
  </div>
}

export function GithubRepositories({ projectId, builtinReady, onClose, desktopDownload, participants }) {
  const { t, lang } = useI18n()
  const L = labels(lang)
  const root = '/api/projects/' + projectId + '/github'
  const [data, setData] = useState(null)
  const [view, setView] = useState('')
  const [repo, setRepo] = useState(null)
  const [grants, setGrants] = useState(empty)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [remove, setRemove] = useState(null)
  const [revision, setRevision] = useState(0)
  const [loginUrl, setLoginUrl] = useState('')
  const token = useRef(null)
  const [name, setName] = useState('')
  const firstView = data => data.bindings.length ? 'list' : data.install ? 'app' : 'token'
  function show(next, item = null) {
    setView(next); setRepo(item); setName(''); setError(''); setNotice(''); setLoginUrl('')
    setGrants(item ? { agents: item.agents, builtin: item.builtin } : empty)
  }
  const message = e => e.status ? e.message : L('连接中断，请检查网络后重试。', 'Connection lost. Check your network and try again.')
  async function load() {
    const next = await get(root)
    setData(next)
    return next
  }
  async function reload() {
    try { show(firstView(await load())) } catch (e) { setError(message(e)) }
  }
  useEffect(() => { reload() }, [root])
  useEffect(() => {
    if (!loginUrl) return
    const check = async () => {
      try {
        const next = await load()
        if (next.account) { setRevision(value => value + 1); show('app') }
      } catch (e) { setError(message(e)) }
    }
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [loginUrl])
  async function connect() {
    const tab = window.open('about:blank', '_blank')
    if (tab) tab.opener = null
    setBusy(true); setError('')
    try {
      const { url } = await post(root + '/authorize')
      setLoginUrl(url)
      if (tab) tab.location.replace(url)
    } catch (e) { tab?.close(); setError(message(e)) } finally { setBusy(false) }
  }
  async function save(event) {
    event.preventDefault()
    if (busy) return
    if (view === 'token' && !window.isSecureContext) {
      setError(L('请在 HTTPS 或本机页面中输入令牌。', 'Use HTTPS or localhost to enter a token.'))
      return
    }
    setBusy(true); setError(''); setNotice('')
    try {
      if (view === 'edit') await patch(root + '/bindings/' + repo.id, grants)
      else {
        const source = view === 'token'
          ? { name: name.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\/$/, '').replace(/\.git$/, ''), token: token.current.value.trim() }
          : { name: repo.name, installation: repo.installation, page: repo.page, repo_id: repo.id }
        await post(root + '/bindings', { ...source, ...grants })
      }
      if (token.current) token.current.value = ''
      show('list')
      await load()
      setNotice(L('已保存授权设置。', 'Access settings saved.'))
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }
  async function verify(item) {
    setBusy(true); setError(''); setNotice('')
    try {
      const { commit } = await post(root + '/bindings/' + item.id + '/verify')
      await load()
      setNotice(item.name + L(' 可读取，当前提交 ', ' is readable at ') + commit.slice(0, 8))
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }
  const title = L('GitHub 仓库', 'GitHub repositories')
  const choices = data?.connections ?? []
  const granted = item => [item.builtin && 'Miraleaf AI', ...choices.filter(c => item.agents.includes(c.id)).map(c => c.name)].filter(Boolean)
  const mode = view === 'app' || view === 'token'
  const ready = view === 'token' || !!repo
  return <Modal label={title} onClose={() => !busy && onClose()}>
    <div className="modal gh-dialog">
      <div className="row gap-s"><Github size={18}/><h3 className="serif grow">{title}</h3>
        <button className="ghost tiny" aria-label={t('uxClose')} disabled={busy} onClick={onClose}><X size={16}/></button>
      </div>
      <div className="muted small">{L('仅你选中的 Agent 可以在本论文项目中读取仓库默认分支。合作者不会获得访问权限。', 'Only the agents you select can read the default branch in this paper. Collaborators do not inherit access.')}</div>
      {!data && (error ? <button onClick={reload}>{L('重试', 'Retry')}</button> : <span role="status">{t('uxLoading')}</span>)}
      {data && <>
        {data.account && view !== 'edit' && <GithubAccount account={data.account} onDisconnect={reload}/>}
        {view === 'list' && <>
          {data.bindings.map(item => <section key={item.id} className="gh-card gh-stack">
            <div className="row gap-s wrap">
              <a className="strong grow" target="_blank" rel="noreferrer" href={'https://github.com/' + item.name}>{item.name} <ExternalLink size={12}/></a>
              {item.private && <span className="row gap-s muted small"><LockKeyhole size={12}/>{L('私有', 'Private')}</span>}
            </div>
            <div className="row gap-s small muted"><GitBranch size={13}/>{item.branch} · {item.app ? 'GitHub App' : L('细粒度令牌', 'Fine-grained token')}</div>
            <div className="small">{granted(item).join(' · ') || L('尚未授权任何 Agent', 'No agents authorized')}</div>
            <div className="row gap-s wrap">
              <button className="small" disabled={busy} onClick={() => show('edit', item)}>{L('管理授权', 'Manage access')}</button>
              <button className="small ghost" disabled={busy} onClick={() => verify(item)}>{L('验证访问', 'Check access')}</button>
              <span className="grow"/>
              <button className="small ghost danger" disabled={busy} onClick={() => setRemove(item)}>{L('解绑', 'Unlink')}</button>
            </div>
          </section>)}
          <button className="primary" disabled={busy} onClick={() => show(data.install ? 'app' : 'token')}><Plus size={15}/>{L('绑定其他仓库', 'Link another repository')}</button>
        </>}
        {mode && data.install && <div className="segmented">
          <button disabled={busy} className={view === 'app' ? 'on' : ''} onClick={() => show('app')}>GitHub App</button>
          <button disabled={busy} className={view === 'token' ? 'on' : ''} onClick={() => show('token')}>{L('细粒度令牌', 'Fine-grained token')}</button>
        </div>}
        {view === 'app' && <>
          <div className="row wrap gap-s small">
            <a className="link" href={data.install} target="_blank" rel="noreferrer">{L('在 GitHub 选择允许访问的仓库', 'Choose repositories on GitHub')} <ExternalLink size={12}/></a>
            <span className="grow"/>
            {data.account && <button className="ghost small" disabled={busy} onClick={connect}>{L('重新连接', 'Reconnect')}</button>}
          </div>
          {!data.account && <button className="primary" disabled={busy} onClick={connect}>{L('连接 GitHub 账号', 'Connect GitHub account')}</button>}
          {loginUrl && <div className="small row gap-s wrap">
            <a href={loginUrl} target="_blank" rel="noreferrer">{L('前往 GitHub 授权', 'Authorize on GitHub')} ↗</a>
            <button onClick={reload}>{L('已授权，刷新', 'Refresh after authorization')}</button>
          </div>}
          {data.account && <Picker key={revision} root={root} onSelect={setRepo} repo={repo} L={L}/>}
        </>}
        {view === 'edit' && <strong>{repo.name}</strong>}
        {view !== 'list' && <form className="gh-stack" onSubmit={save}>
          {view === 'token' && <>
            <label>{L('仓库名称或 GitHub 链接', 'Repository name or GitHub URL')}
              <input required maxLength={180} placeholder="owner/repository" autoComplete="off" value={name} onChange={e => { setError(''); setName(e.target.value) }}/></label>
            <label>{L('GitHub 细粒度令牌', 'GitHub fine-grained token')}
              <input ref={token} type="password" onChange={() => setError('')} required pattern="github_pat_[a-zA-Z0-9_]+" maxLength={256} placeholder="github_pat_…" autoComplete="off"/></label>
            <div className="muted small"><a href={tokenUrl} target="_blank" rel="noreferrer">{L('在 GitHub 创建令牌', 'Create a token on GitHub')} <ExternalLink size={12}/></a>
              {' · '}{L('仅选择目标仓库，将 Contents 设为只读。凭据在此服务器加密保存，不交给 Agent。', 'Select only this repository and grant read-only Contents access. Credentials are encrypted on this server and never sent to agents.')}</div>
          </>}
          {ready && <>
            <div className="row gap-s wrap"><strong className="grow">{L('允许读取的 Agent', 'Agents with read access')}</strong>
              <button type="button" className="ghost small" disabled={busy} onClick={() => setConnecting(true)}>{L('连接外部 Agent', 'Connect external agent')}</button></div>
            <div className="gh-options">
              {(builtinReady || grants.builtin) && <label className="gh-choice">
                <input type="checkbox" checked={grants.builtin} onChange={e => setGrants({ ...grants, builtin: e.target.checked })}/>Miraleaf AI
              </label>}
              {choices.map(c => <label key={c.id} className="gh-choice">
                <input type="checkbox" checked={grants.agents.includes(c.id)} onChange={e => setGrants({ ...grants,
                  agents: e.target.checked ? [...grants.agents, c.id] : grants.agents.filter(id => id !== c.id) })}/>
                <span className="grow">{c.name}</span><span className="small muted">{c.projectId ? L('本项目', 'Project') : L('账号', 'Account')} · {c.id.slice(0, 8)}</span>
              </label>)}
              {!choices.length && !builtinReady && !grants.builtin && <div className="small muted pad">{L('可先绑定仓库，连接 Agent 后再授权。', 'You can link the repository now and grant access after connecting an agent.')}</div>}
            </div>
            {granted(grants).length > 0 && <div className="small muted">{L('所选 Agent 及其模型服务商可能收到读取的代码。请勿授权含有密钥或敏感数据的仓库。', 'Selected agents and their model providers may receive code. Avoid repositories with secrets or sensitive data.')}</div>}
          </>}
          <div className="row gap-s wrap">
            {data.bindings.length > 0 && <button type="button" disabled={busy} onClick={() => show('list')}>{t('cancel')}</button>}
            <span className="grow"/>
            {ready && <button className="primary" disabled={busy}>{busy ? t('uxSaving') : view === 'edit' ? L('保存授权', 'Save access') :
              granted(grants).length ? L('绑定并授权只读访问', 'Link and grant read access') : L('仅绑定仓库', 'Link without granting access')}</button>}
          </div>
        </form>}
      </>}
      {error && <div role="alert" className="error-box">{error}</div>}
      {notice && <div role="status" className="row gap-s small"><Check size={15}/>{notice}</div>}
      {connecting && <ConnectAgent projectId={projectId} builtinReady={builtinReady} participants={participants} desktopDownload={desktopDownload}
        onClose={() => { setConnecting(false); load().catch(e => setError(message(e))) }}/>}
      {remove && <ConfirmAction title={L('解绑仓库？', 'Unlink repository?')} action={L('解绑', 'Unlink')} onClose={() => setRemove(null)}
        detail={remove.name + L(' 将从本项目解绑，所有已授权 Agent 将无法继续读取。已生成的答复会保留。', ' will be removed from this paper. All agents lose future access. Existing replies are kept.')}
        onConfirm={async () => { await del(root + '/bindings/' + remove.id); await reload() }}/>}
    </div>
  </Modal>
}
