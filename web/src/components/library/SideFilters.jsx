import { CircleAlert, Clock, FileClock, Folder, Inbox, Tag, Tags } from 'lucide-react'
import { useI18n } from '../../i18n.js'
import { SMART } from './status.js'

const ICONS = { recent: Clock, preprint: FileClock, incomplete: CircleAlert, untagged: Tags }

/** Under the collections: the filters people keep reaching for (recent, preprints, incomplete, untagged) and the collection's tags, each with its count. */
export function SideFilters({ items, smart, tag, folder, onFolder, onSmart, onTag }) {
  const { t } = useI18n()
  const sources = items.filter(item => item.kind !== 'concept')
  const tags = new Map()
  const folders = new Map()
  for (const { folder } of sources) if (folder) folders.set(folder, (folders.get(folder) ?? 0) + 1)
  for (const item of sources) for (const name of item.tags ?? []) tags.set(name, (tags.get(name) ?? 0) + 1)
  const sorted = [...tags].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  return (
    <div className="lib-filters">
      <button className={`lib-filter ${!smart && !tag && !folder ? 'active' : ''}`} onClick={() => { onSmart(''); onTag(''); onFolder('') }}><Inbox size={13} /><span className="grow">{t('libFilterAll')}</span><span className="muted small">{sources.length}</span></button>
      {Object.keys(SMART).map(name => {
        const Icon = ICONS[name]
        const count = sources.filter(SMART[name]).length
        if (!count && smart !== name) return null
        return <button key={name} className={`lib-filter ${smart === name ? 'active' : ''}`} onClick={() => { onSmart(smart === name ? '' : name); onTag('') }}><Icon size={13} /><span className="grow">{t(`libFilter${name[0].toUpperCase()}${name.slice(1)}`)}</span><span className="muted small">{count}</span></button>
      })}
      {folders.size > 0 && <div className="lib-filters-head">{t('libFolders')}</div>}
      {[...folders].sort(([a],[b]) => a.localeCompare(b)).map(([name,count]) =>
        <button key={name} className={`lib-filter ${name === folder ? 'active' : ''}`} onClick={() => { onFolder(folder === name ? '' : name); onSmart(''); onTag('') }}>
          <Folder size={14}/><span className="ellipsis grow" title={name}>{name}</span><span className="muted small">{count}</span>
        </button>)}
      {sorted.length > 0 && <div className="lib-filters-head"><Tag size={11} />{t('libTagsHead')}</div>}
      <div className="lib-tags">
        {sorted.slice(0, 40).map(([name, count]) => (
          <button key={name} className={`lib-tag ${tag === name ? 'active' : ''}`} onClick={() => { onTag(tag === name ? '' : name); onSmart('') }}>{name}<span>{count}</span></button>
        ))}
      </div>
    </div>
  )
}
