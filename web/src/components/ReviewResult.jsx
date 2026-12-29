import { useEffect, useState } from 'react'
import { CheckCircle2, CircleAlert, Play, Undo2, X } from 'lucide-react'
import { hasDesktop } from '../desktop.js'
import { useI18n } from '../i18n.js'
import { post } from '../api.js'

// 编译成功只证明这一份源文件生成了 PDF，排版与内容仍由作者核对。
export function ReviewResult({ result, projectId, busy, verify, open, locate, review, dismiss, reverted, shared, sharing }) {
  const { lang } = useI18n()
  const zh = lang === 'zh'
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (!result.undo) return
    const timer = setTimeout(() => setExpired(true), Math.max(0, result.undo.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [result.undo])
  async function undo() {
    setSaving(true)
    try {
      await post(`/api/projects/${projectId}/proposals/undo`, { token: result.undo.token })
      reverted()
    } catch (problem) { setError(problem.message) } finally { setSaving(false) }
  }

  const { applied, conflicts, status, path } = result
  const valid = status === 'verified'
  const web = shared && !shared.stale
    ? (zh ? '可核对最新共享 PDF' : 'Shared PDF is up to date')
    : !sharing ? (zh ? '共享已关闭，请在桌面端编译' : 'Sharing off. Build in the desktop app.')
      : (zh ? '等待桌面端编译并共享新版 PDF' : 'Waiting for a new PDF from the desktop app')
  const caption = {
    ready: zh ? '待编译验证' : 'Ready to verify',
    stale: zh ? '文稿已变化，请重新验证' : 'Source changed. Verify again.',
    unknown: zh ? '未能核对版本，请重试' : 'Could not confirm the version. Try again.',
    failed: zh ? '编译未通过，请检查错误' : 'Build failed. Check errors.',
    verified: zh ? '编译通过，请核对排版' : 'Build passed. Check the layout.',
    undone: zh ? '已撤销，修改已回到待审列表' : 'Undone. Edits are ready for review again.',
  }
  return <div className={`review-result small ${valid ? 'passed' : ''}`}>
    <span className="review-outcome" role="status">
      {valid && <CheckCircle2 size={15}/>}
      {!!conflicts && <CircleAlert size={15}/>}
      {applied > 0 && (zh ? `已接受 ${applied} 处 · ` : `${applied} accepted · `)}
      {conflicts ? (zh ? `${conflicts} 处冲突未应用` : `${conflicts} conflicts left open`)
        : status === 'undone' ? caption.undone : !hasDesktop ? web : busy ? (zh ? '正在准备或编译…' : 'Preparing or building…') : caption[status]}
    </span>
    <div className="row gap wrap">
      {conflicts || status === 'undone' ? <button className="link small" onClick={review}>{zh ? '查看待审' : 'Review'}</button> :
        hasDesktop && !valid ? <button className="small primary" onClick={verify} disabled={busy || saving}><Play size={12}/>{zh ? '编译验证' : 'Build & verify'}</button>
        : (valid || shared && !shared.stale) && <button className="link small" onClick={open}>{zh ? '查看 PDF' : 'View PDF'}</button>}
      {valid && result.line && /\.tex$/i.test(path) && <button className="link small" onClick={locate} title={`${path}:${result.line}`}>{zh ? '定位首处修改' : 'Locate first edit'}</button>}
      {result.undo && !expired && <button className="ghost small" onClick={undo} disabled={busy || saving}
        title={zh ? '10 分钟内可撤销本次接受，文件已变更时不会覆盖' : 'Undo this acceptance within 10 minutes if the files are unchanged'}>
        <Undo2 size={13}/>{zh ? '撤销本次' : 'Undo'}
      </button>}
      <button className="tiny ghost" aria-label={zh ? '关闭验证提示' : 'Dismiss verification'} disabled={saving} onClick={dismiss}><X size={14}/></button>
    </div>
    {error && <span role="alert" className="danger">{error}</span>}
  </div>
}
