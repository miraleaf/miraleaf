import { Modal } from './Modal.jsx'
import { useEffect, useRef, useState } from 'react'
import { FolderSearch, Loader2, ShieldCheck, X } from 'lucide-react'
import { post } from '../api.js'
import { useI18n } from '../i18n.js'
import { exclusion, scanProject, scanStats } from '../../../shared/scan.js'

/* The folder handle is remembered per project (IndexedDB) so a re-scan is one click plus the browser's own permission prompt. */
function handles() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('miraleaf-local', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('folders')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
async function stored(projectId, value) {
  try {
    const db = await handles()
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('folders', value === undefined ? 'readonly' : 'readwrite')
      const request = value === undefined ? tx.objectStore('folders').get(projectId) : tx.objectStore('folders').put(value, projectId)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } catch { return undefined }
}

const reader = handle => async () => {
  const file = await handle.getFile()
  if (file.size > 1_500_000) throw new Error('large')
  return file.text()
}

/** Walk an authorised directory handle. Ignored folders are never entered; .git is read only for HEAD, refs and the remote URL. */
async function walk(dir, prefix, out) {
  for await (const [name, handle] of dir.entries()) {
    const path = prefix ? `${prefix}/${name}` : name
    if (handle.kind === 'directory') {
      if (path === '.git') {
        for (const item of ['HEAD', 'config', 'packed-refs']) {
          try { out.push({ path: `.git/${item}`, size: 0, read: reader(await handle.getFileHandle(item)) }) } catch { /* absent */ }
        }
        try {
          const ref = (await (await (await handle.getFileHandle('HEAD')).getFile()).text()).match(/^ref:\s*(.+)$/m)?.[1]?.trim()
          if (ref && !ref.includes('..')) {
            let node = handle
            const parts = ref.split('/')
            for (const part of parts.slice(0, -1)) node = await node.getDirectoryHandle(part)
            out.push({ path: `.git/${ref}`, size: 0, read: reader(await node.getFileHandle(parts.at(-1))) })
          }
        } catch { /* packed ref */ }
        continue
      }
      if (exclusion(`${path}/x`) || out.length > 20000) continue
      await walk(handle, path, out)
    } else out.push({ path, size: 0, read: reader(handle) })
  }
}

function fromInput(fileList) {
  return [...fileList].map(file => ({
    path: file.webkitRelativePath.split('/').slice(1).join('/'), size: file.size,
    read: () => file.text(),
  })).filter(file => file.path && (!file.path.startsWith('.git/') || /^\.git\/(HEAD|config|packed-refs|refs\/heads\/.+)$/.test(file.path)))
}

export function LocalScan({ projectId, onClose, onDone }) {
  const { t, lang } = useI18n()
  const L = (zh, en) => lang === 'zh' ? zh : en
  const [stage, setStage] = useState('intro')
  const [progress, setProgress] = useState([0, 0])
  const [scan, setScan] = useState(null)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [remembered, setRemembered] = useState(null)
  const input = useRef(null)
  const native = typeof window.showDirectoryPicker === 'function'

  useEffect(() => { if (native) stored(projectId).then(handle => handle && setRemembered(handle)) }, [projectId])

  async function run(files, name) {
    setStage('scanning')
    setError('')
    try {
      const summary = await scanProject(files, { name, onProgress: (done, total) => setProgress([done, total]) })
      setScan(summary)
      setStage('preview')
    } catch (problem) { setError(problem.message); setStage('intro') }
  }

  async function pick(existing) {
    try {
      let handle = existing
      if (handle) {
        if (await handle.requestPermission({ mode: 'read' }) !== 'granted') return
      } else handle = await window.showDirectoryPicker({ mode: 'read', id: 'miraleaf-project' })
      await stored(projectId, handle)
      setStage('scanning')
      const files = []
      await walk(handle, '', files)
      await run(files, handle.name)
    } catch (problem) { if (problem.name !== 'AbortError') { setError(problem.message); setStage('intro') } }
  }

  async function upload() {
    setStage('uploading')
    try {
      setResult(await post(`/api/projects/${projectId}/ontology/scan`, scan))
      setStage('done')
      onDone?.()
    } catch (problem) { setError(problem.message); setStage('preview') }
  }

  const stats = scan ? scanStats(scan) : null
  return (
    <Modal label={t('scanLocal')} onClose={onClose}>
      <div className="modal local-scan" onClick={event => event.stopPropagation()}>
        <div className="row between"><h3 className="serif"><FolderSearch size={17} /> {L('分析本地项目', 'Analyse a local project')}</h3><button className="ghost tiny" aria-label={t('uxClose')} onClick={onClose}><X size={14} /></button></div>
        {error && <div className="error-box small">{error}</div>}

        {stage === 'intro' && (
          <>
            <p>{L('选择存放实验代码和结果的本地文件夹。分析在你的浏览器里完成，然后把一份结构摘要连进这篇论文的图谱：哪段表述由哪个结果文件支撑、结果由哪个脚本生成、脚本依赖哪些模块和数据。', 'Choose the local folder with your experiment code and results. The analysis runs in your browser; a structural summary is then linked into this paper’s graph: which statement rests on which result file, which script produced it, and what that script imports and reads.')}</p>
            <div className="consent small">
              <div className="row gap-s"><ShieldCheck size={15} className="leaf" /><strong>{L('会上传', 'Uploaded')}</strong></div>
              <p>{L('文件路径、函数与类名、脚本读写的文件名、命令行参数名、结果文件（json / csv）里的数值、图片文件名、当前 git 提交号与远程仓库地址。', 'File paths, function and class names, file names scripts read and write, argument names, numbers inside result files (json / csv), figure file names, the current git commit and remote URL.')}</p>
              <div className="row gap-s"><ShieldCheck size={15} className="leaf" /><strong>{L('不会上传', 'Never uploaded')}</strong></div>
              <p>{L('源代码正文、数据集内容、模型权重。.env、密钥、证书、credentials / secrets 等文件完全不会被打开；node_modules、虚拟环境、checkpoints 等目录会跳过。上传前你可以先看到完整摘要。', 'Source code bodies, dataset contents, model weights. .env files, keys, certificates and credentials/secrets files are never opened; node_modules, virtualenvs, checkpoints and similar folders are skipped. You see the full summary before anything is sent.')}</p>
            </div>
            <div className="row gap-s wrap">
              {native && <button className="primary" onClick={() => pick()}><FolderSearch size={14} />{L('选择文件夹并授权读取', 'Choose a folder and allow reading')}</button>}
              {native && remembered && <button onClick={() => pick(remembered)}>{L('重新分析', 'Re-scan')} “{remembered.name}”</button>}
              {!native && <button className="primary" onClick={() => input.current?.click()}><FolderSearch size={14} />{L('选择文件夹', 'Choose a folder')}</button>}
              <input ref={input} type="file" webkitdirectory="" multiple hidden onChange={event => event.target.files.length && run(fromInput(event.target.files), event.target.files[0].webkitRelativePath.split('/')[0])} />
            </div>
            <p className="muted small">{L('也可以在终端里运行：', 'Or from a terminal: ')}<code>node Miraleaf/bin/miraleaf.mjs scan . --dry-run</code></p>
          </>
        )}

        {stage === 'scanning' && <p className="row gap-s"><Loader2 size={15} className="spin" />{L('正在本机分析…', 'Analysing locally…')} {progress[1] ? `${progress[0]} / ${progress[1]}` : ''}</p>}

        {(stage === 'preview' || stage === 'uploading') && stats && (
          <>
            <p>{L('以下是将要上传的摘要，尚未发送任何内容。', 'This is the summary that would be uploaded. Nothing has been sent yet.')}</p>
            <div className="scan-stats">
              {[[stats.code, L('代码文件', 'code files')], [stats.functions, L('函数 / 类', 'functions / classes')], [stats.results, L('结果文件', 'result files')], [stats.metrics, L('数值', 'numbers')], [stats.figures, L('图片', 'figures')]].map(([value, label]) => <div key={label}><strong>{value}</strong><span>{label}</span></div>)}
            </div>
            <p className="small muted">
              {stats.commit ? `git ${stats.commit.slice(0, 10)}${scan.git.repo ? ` · ${scan.git.repo}` : ''}` : L('未发现 git 仓库', 'no git repository found')}
              {' · '}{L('已排除', 'excluded')}: {stats.skipped.secret} {L('个敏感文件', 'secret files')}, {stats.skipped.ignored} {L('个忽略目录内文件', 'in ignored folders')}, {stats.skipped.other + stats.skipped.large} {L('个其他', 'other')}
            </p>
            <details className="small"><summary>{L('查看完整摘要（JSON）', 'Inspect the full summary (JSON)')}</summary><pre className="scan-json">{JSON.stringify(scan, null, 1).slice(0, 200000)}</pre></details>
            {stats.code + stats.results === 0 && <div className="error-box small">{L('这个文件夹里没有找到代码或结果文件。', 'No code or result files were found in this folder.')}</div>}
            <div className="row gap-s">
              <button className="primary" disabled={stage === 'uploading' || stats.code + stats.results === 0} onClick={upload}>{stage === 'uploading' ? <Loader2 size={14} className="spin" /> : null}{L('上传摘要并建立图谱', 'Upload summary and build the graph')}</button>
              <button className="ghost" onClick={onClose}>{L('取消', 'Cancel')}</button>
            </div>
          </>
        )}

        {stage === 'done' && result && (
          <>
            <p>{L('图谱已更新：', 'Graph updated: ')}{result.code} {L('个代码文件', 'code files')}, {result.results} {L('个结果文件', 'result files')}, {result.figures} {L('张论文用图', 'paper figures')}, {result.datasets} {L('个数据集', 'datasets')}.</p>
            <p>{result.claims > 0
              ? L(`在论文中找到 ${result.claims} 处数值与结果文件吻合的表述，已登记为声明并连到证据。`, `${result.claims} statements in the paper whose numbers match a result file were registered as claims and linked to their evidence.`)
              : L('没有在论文中找到与结果文件数值吻合的新表述（已有的声明保持不变）。', 'No new statements in the paper matched numbers in the result files (existing claims are kept).')}</p>
            <button className="primary" onClick={onClose}>{L('查看图谱', 'View the graph')}</button>
          </>
        )}
      </div>
    </Modal>
  )
}
