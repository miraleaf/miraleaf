import { useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, File, FileCode2, FileImage, FilePlus2, FolderClosed, FolderOpen, MoreHorizontal, Star, Upload } from 'lucide-react'
import { api, del, patch } from '../api.js'
import { newTextFile } from '@shared/project-file.js'
import { NameDialog } from './Modal.jsx'
import { ConfirmAction } from './ConfirmAction.jsx'
import { useI18n } from '../i18n.js'

function buildTree(files) {
  const root = { name: '', children: new Map(), files: [] }
  for (const file of files) {
    const parts = file.path.split('/')
    let node = root
    for (const part of parts.slice(0, -1)) {
      if (!node.children.has(part)) node.children.set(part, { name: part, path: node.path ? `${node.path}/${part}` : part, children: new Map(), files: [] })
      node = node.children.get(part)
    }
    node.files.push(file)
  }
  return root
}

const iconFor = path => /\.(png|jpe?g|gif|pdf|eps)$/i.test(path) ? FileImage : /\.(tex|sty|cls|bib)$/i.test(path) ? FileCode2 : File

export function FileTree({ project, currentId, onOpen, canEdit, onError }) {
  const { t, lang } = useI18n()
  const L = (zh, en) => lang === 'zh' ? zh : en
  function preview(input) {
    const { path, issue } = newTextFile(input, project.files)
    if (issue) return { error: {
      invalid: L('请检查文件路径，例如 sections/intro.tex。文件夹之间用 / 分隔。', 'Check the path. Separate folders with / as in sections/intro.tex.'),
      upload: L('图片、PDF 和字体请用「上传」添加。', 'Use Upload to add images, PDFs or fonts.'),
      unsupported: L('不支持此后缀。可使用 .tex、.bib、.sty 或 .txt 等文本格式。', 'Unsupported extension. Use a text format such as .tex, .bib, .sty or .txt.'),
      duplicate: L('同名文件已存在。请打开已有文件或换个名称。', 'That file already exists. Open it or choose another name.'),
      conflict: L('文件与文件夹不能同名，请更改路径。', 'A file and a folder cannot share a name. Change the path.'),
    }[issue] }
    return { path, hint: path ? L('将创建 ', 'Creating ') + path : L('省略后缀时会补上 .tex。', 'Leave off the extension to use .tex.') }
  }
  const tree = useMemo(() => buildTree(project.files), [project.files])
  const [collapsed, setCollapsed] = useState({})
  const [dialog, setDialog] = useState(null)
  const [menu, setMenu] = useState(null)
  const [dragging, setDragging] = useState(false)
  const uploader = useRef(null)
  const run = async action => { try { await action() } catch (problem) { onError(problem.message) } }

  async function uploadFiles(list, folder = '') {
    for (const file of list) {
      const target = folder ? `${folder}/${file.name}` : file.name
      await run(() => api('POST', `/api/projects/${project.id}/files?path=${encodeURIComponent(target)}`, file, { headers: { 'content-type': 'application/octet-stream' } }))
    }
  }

  function renderNode(node, depth) {
    const folders = [...node.children.values()].sort((a, b) => a.name.localeCompare(b.name))
    const files = [...node.files].sort((a, b) => a.path.localeCompare(b.path))
    return (
      <>
        {folders.map(folder => (
          <div key={folder.path}>
            <button type="button" className="tree-row folder" aria-expanded={!collapsed[folder.path]} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => setCollapsed({ ...collapsed, [folder.path]: !collapsed[folder.path] })}>
              {collapsed[folder.path] ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              {collapsed[folder.path] ? <FolderClosed size={14} /> : <FolderOpen size={14} />}
              <span className="ellipsis" title={folder.name}>{folder.name}</span>
            </button>
            {!collapsed[folder.path] && renderNode(folder, depth + 1)}
          </div>
        ))}
        {files.map(file => {
          const Icon = iconFor(file.path)
          return (
            <div key={file.id} className={`tree-row file ${currentId === file.id ? 'active' : ''}`} style={{ paddingLeft: 22 + depth * 14 }}>
              <button type="button" className="file-open" title={file.path} onClick={() => { setMenu(null); onOpen(file) }}>
                <Icon size={14} />
                <span className="grow ellipsis">{file.path.split('/').pop()}</span>
                {project.main === file.path && <Star size={11} className="leaf" title={t('main')} />}
              </button>
              {canEdit && <button className="ghost tiny hover-only" aria-expanded={menu === file.id} aria-label={`${t('uxMore')} · ${file.path}`} onClick={event => { event.stopPropagation(); setMenu(menu === file.id ? null : file.id) }}><MoreHorizontal size={13} /></button>}
              {menu === file.id && (
                <div className="menu" onClick={event => event.stopPropagation()}>
                  <button onClick={() => { setMenu(null); setDialog({ type: 'rename', file }) }}>{t('rename')}</button>
                  {file.path.endsWith('.tex') && <button onClick={() => { setMenu(null); run(() => patch(`/api/projects/${project.id}`, { main: file.path })) }}>{t('setMain')}</button>}
                  <button className="danger" onClick={() => { setMenu(null); setDialog({ type: 'delete', file }) }}>{t('delete')}</button>
                </div>
              )}
            </div>
          )
        })}
      </>
    )
  }

  return (
    <div className={`file-tree ${dragging ? 'dragging' : ''}`}
      onDragOver={event => { if (canEdit) { event.preventDefault(); setDragging(true) } }}
      onDragLeave={() => setDragging(false)}
      onDrop={event => { event.preventDefault(); setDragging(false); if (canEdit) uploadFiles([...event.dataTransfer.files]) }}>
      <div className="side-head">
        <span className="strong small">{t('files')}</span>
        <span className="grow" />
        {canEdit && (
          <>
            <button className="ghost tiny" title={t('newFile')} onClick={() => { setDialog({ type: 'newFile' }) }}><FilePlus2 size={14} /></button>
            <button className="ghost tiny" title={t('uxFiles')} onClick={() => uploader.current?.click()}><Upload size={14} /></button>
            <input ref={uploader} type="file" multiple hidden onChange={event => { uploadFiles([...event.target.files]); event.target.value = '' }} />
          </>
        )}
      </div>
      <div className="tree-scroll" onKeyDown={event => { if (event.key === 'Escape' && menu) { event.preventDefault(); setMenu(null) } }}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenu(null) }}>{renderNode(tree, 0)}</div>
      {dialog?.type === 'delete' && <ConfirmAction title={t('delete') + ' · ' + dialog.file.path} action={t('delete')}
        onConfirm={() => del(`/api/projects/${project.id}/files/${dialog.file.id}`)} onClose={() => setDialog(null)} />}
      {dialog && dialog.type !== 'delete' && <NameDialog label={t(dialog.type)} initial={dialog.file?.path} placeholder="sections/new.tex"
        preview={dialog.file ? undefined : preview}
        action={t(dialog.file ? 'rename' : 'create')} onClose={() => setDialog(null)}
        onSave={async path => {
          if (dialog.file) return patch(`/api/projects/${project.id}/files/${dialog.file.id}`, { path })
          // 预览后协作者仍可能先创建同名文件，交给服务器再次检查。
          const created = await api('POST', `/api/projects/${project.id}/files`, { path, content: '' }, { headers: { 'If-None-Match': '*' } })
          onOpen({ id: created.id, path, type: 'text' })
        }} />}
      {dragging && <div className="drop-hint small">{t('dropHere')}</div>}
    </div>
  )
}
