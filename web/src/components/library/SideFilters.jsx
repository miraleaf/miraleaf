import { useState } from 'react'
import { ChevronDown, ChevronRight, CircleAlert, Clock, FileClock, Folder, Inbox, Tag, Tags } from 'lucide-react'
import { useI18n } from '../../i18n.js'
import { SMART } from './status.js'

const ICONS = { recent: Clock, preprint: FileClock, incomplete: CircleAlert, untagged: Tags }

/** Under the collections: the filters people keep reaching for (recent, preprints, incomplete, untagged) and the collection's tags, each with its count. */
export function SideFilters({ items, concepts, onSources, smart, tag, folder, onFolder, onSmart, onTag, folderTree = [], sortFolderNames }) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(() => new Map())
  const sources = items.filter(item => item.kind !== 'concept')
  const tags = new Map()
  const folders = new Map()
  const folderCounts = new Map()
  for (const item of sources) {
    if (item.folder) folders.set(item.folder, (folders.get(item.folder) ?? 0) + 1)
    for (const name of item.tags ?? []) tags.set(name, (tags.get(name) ?? 0) + 1)
    for (const key of item.folderImport?.folders ?? item.zotero?.folders ?? []) folderCounts.set(key, (folderCounts.get(key) ?? 0) + 1)
  }
  const sorted = [...tags].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const imported = new Map()
  const byKey = new Map()
  for (const entry of folderTree) {
    byKey.set(entry.key, entry)
    if (!imported.has(entry.parent)) imported.set(entry.parent, [])
    imported.get(entry.parent).push(entry)
  }
  if (sortFolderNames) {
    const alphabet = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
    for (const [parent, children] of imported) if (parent !== null) children.sort((a, b) => alphabet.compare(a.name, b.name))
  }
  const ancestors = new Set()
  for (let ancestor = byKey.get(folder)?.parent; ancestor && !ancestors.has(ancestor); ancestor = byKey.get(ancestor)?.parent) ancestors.add(ancestor)
  function chooseFolder(key) {
    if (concepts) onSources()
    onFolder(key === folder ? '' : key)
    onSmart('')
    onTag('')
  }
  function tree(parent) {
    const children = imported.get(parent)
    return children?.length ? <ul className="lib-folder-tree">
      {children.map(entry => {
        const opened = expanded.get(entry.key) ?? (parent === null || ancestors.has(entry.key))
        return <li key={entry.key}>
          <div className="lib-folder-row">
            {imported.has(entry.key) && <button type="button" className="ghost lib-folder-toggle" aria-expanded={opened}
              aria-label={t(opened ? 'libCollapseFolder' : 'libExpandFolder').replace('{name}', entry.name)}
              onClick={() => setExpanded(previous => new Map(previous).set(entry.key, !opened))}>
              {opened ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>}
            <button className={`lib-filter ${entry.key === folder ? 'active' : ''}`} aria-pressed={entry.key === folder} onClick={() => chooseFolder(entry.key)}>
              <Folder size={14} /><span className="ellipsis grow" title={entry.name}>{entry.name}</span>
              <span className="muted small">{folderCounts.get(entry.key) ?? 0}</span>
            </button>
          </div>
          {opened && tree(entry.key)}
        </li>
      })}
    </ul> : null
  }
  return (
    <div className="lib-filters">
      <button className={`lib-filter ${!concepts && !smart && !tag && !folder ? 'active' : ''}`} onClick={() => { onSources(); onSmart(''); onTag(''); onFolder('') }}><Inbox size={13} /><span className="grow">{t('libFilterAll')}</span><span className="muted small">{sources.length}</span></button>
      {Object.keys(SMART).map(name => {
        const Icon = ICONS[name]
        const count = sources.filter(SMART[name]).length
        if (!count && smart !== name) return null
        return <button key={name} className={`lib-filter ${smart === name ? 'active' : ''}`} onClick={() => { if (concepts) onSources(); onSmart(smart === name ? '' : name); onTag('') }}><Icon size={13} /><span className="grow">{t(`libFilter${name[0].toUpperCase()}${name.slice(1)}`)}</span><span className="muted small">{count}</span></button>
      })}
      {(folders.size > 0 || folderTree.length > 0) && <div className="lib-filters-head">{t('libFolders')}</div>}
      {tree(null)}
      {[...folders].sort(([a],[b]) => a.localeCompare(b)).map(([name,count]) =>
        <button key={name} className={`lib-filter ${name === folder ? 'active' : ''}`} onClick={() => { if (concepts) onSources(); onFolder(folder === name ? '' : name); onSmart(''); onTag('') }}>
          <Folder size={14}/><span className="ellipsis grow" title={name}>{name}</span><span className="muted small">{count}</span>
        </button>)}
      {sorted.length > 0 && <div className="lib-filters-head"><Tag size={11} />{t('libTagsHead')}</div>}
      <div className="lib-tags">
        {sorted.slice(0, 40).map(([name, count]) => (
          <button key={name} className={`lib-tag ${tag === name ? 'active' : ''}`} aria-pressed={tag === name} title={name}
            onClick={() => { if (concepts) onSources(); onTag(tag === name ? '' : name); onSmart('') }}>
            <span className="lib-tag-name">{name}</span><span className="lib-tag-count">{count}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
