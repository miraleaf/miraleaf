import { useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, File, FileCode2, FileImage, FilePlus2, FolderClosed, FolderOpen, MoreHorizontal, Star, Upload } from 'lucide-react'
import { api, del, patch, post } from '../api.js'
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
  const { t } = useI18n()
  const tree = useMemo(() => buildTree(project.files), [project.files])
  const [collapsed, setCollapsed] = useState({})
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
            <div className="tree-row folder" style={{ paddingLeft: 8 + depth * 14 }} onClick={() => setCollapsed({ ...collapsed, [folder.path]: !collapsed[folder.path] })}>
              {collapsed[folder.path] ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              {collapsed[folder.path] ? <FolderClosed size={14} /> : <FolderOpen size={14} />}
              <span>{folder.name}</span>
            </div>
            {!collapsed[folder.path] && renderNode(folder, depth + 1)}
          </div>
        ))}
        {files.map(file => {
          const Icon = iconFor(file.path)
          return (
            <div key={file.id} className={`tree-row file ${currentId === file.id ? 'active' : ''}`} style={{ paddingLeft: 22 + depth * 14 }} onClick={() => onOpen(file)}>
              <Icon size={14} />
              <span className="grow ellipsis">{file.path.split('/').pop()}</span>
              {project.main === file.path && <Star size={11} className="leaf" title={t('main')} />}
              {canEdit && <button className="ghost tiny hover-only" onClick={event => { event.stopPropagation(); setMenu(menu === file.id ? null : file.id) }}><MoreHorizontal size={13} /></button>}
              {menu === file.id && (
                <div className="menu" onClick={event => event.stopPropagation()}>
                  <button onClick={() => { setMenu(null); const next = prompt(t('rename'), file.path); if (next && next !== file.path) run(() => patch(`/api/projects/${project.id}/files/${file.id}`, { path: next })) }}>{t('rename')}</button>
                  {file.path.endsWith('.tex') && <button onClick={() => { setMenu(null); run(() => patch(`/api/projects/${project.id}`, { main: file.path })) }}>{t('setMain')}</button>}
                  <button className="danger" onClick={() => { setMenu(null); if (confirm(`${t('delete')} ${file.path}?`)) run(() => del(`/api/projects/${project.id}/files/${file.id}`)) }}>{t('delete')}</button>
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
            <button className="ghost tiny" title={t('newFile')} onClick={() => { const name = prompt(`${t('newFile')} (sections/new.tex)`); if (name) run(() => post(`/api/projects/${project.id}/files`, { path: name.trim(), content: '' }).then(created => onOpen({ id: created.id, path: name.trim(), type: 'text' }))) }}><FilePlus2 size={14} /></button>
            <button className="ghost tiny" title={t('upload')} onClick={() => uploader.current?.click()}><Upload size={14} /></button>
            <input ref={uploader} type="file" multiple hidden onChange={event => { uploadFiles([...event.target.files]); event.target.value = '' }} />
          </>
        )}
      </div>
      <div className="tree-scroll">{renderNode(tree, 0)}</div>
      {dragging && <div className="drop-hint small">{t('dropHere')}</div>}
    </div>
  )
}
