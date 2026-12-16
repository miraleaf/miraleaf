import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Folder, SlidersHorizontal, BookOpen, BookOpenText, Check, CloudDownload, Copy, Download, ExternalLink, FileText, FileUp, Globe, HardDrive, Library as LibraryIcon, Link2, List, MessageSquareQuote, Network, NotebookPen, Plus, Puzzle, RefreshCw, Search, Shapes, Sparkles, Table2, TableProperties, Waypoints, Trash2, Users, X } from 'lucide-react'
import { del, get, kTokens, patch, post, relativeTime } from '../api.js'
import { useI18n } from '../i18n.js'
import { ConfirmAction } from '../components/ConfirmAction.jsx'
import { Modal, NameDialog } from '../components/Modal.jsx'
import { Header } from './Dashboard.jsx'
import { SITE_NAMES, CONCEPT_TYPES, ITEM_KINDS, LINK_KINDS, PAPER_TYPES, fromPage, fromText, normalizeArxiv, paperIdsInText, snapshotPaper, titleOverlap } from '../../../shared/capture.js'
import { bridge, followIdentity } from '../desktop.js'
import { navigate } from '../main.jsx'
import { slot } from '../plugins.js'

import { LibraryGraph } from '../components/LibraryGraph.jsx'
import { AspectTable } from '../components/AspectTable.jsx'
import { PaperMap } from '../components/PaperMap.jsx'
import { readPdf, saveReferences } from '../pdftext.js'
import { pdfSource } from '../components/PdfViewer.jsx'
import { BIB_TARGETS, formatBib, targetName } from '../../../shared/bibformat.js'
import { ClippedContent } from '../components/library/ClippedContent.jsx'
import { LibraryTable } from '../components/library/LibraryTable.jsx'
import { SideFilters } from '../components/library/SideFilters.jsx'
import { CiteCard } from '../components/library/CiteCard.jsx'
import { BulkBar } from '../components/library/BulkBar.jsx'
import { BatchCollect } from '../components/library/BatchCollect.jsx'
import { SMART, SORTS, searchText } from '../components/library/status.js'
import './library-import.css'
import './library.css'

const kindIcon = { paper: FileText, blog: BookOpen, post: MessageSquareQuote, web: Globe, note: NotebookPen, concept: Shapes }
const siteLabel = { ...SITE_NAMES, xiaohongshu: '小红书', zhihu: '知乎', wechat: '微信公众号', jike: '即刻', weibo: '微博', douyin: '抖音', juejin: '掘金' }

// What a paper's type adds to its form, beside title, authors and date: a book has a publisher where an article has a journal.
const PUBLISHED_BY = { book: 'libPublisher', thesis: 'libSchool', report: 'libInstitution' }
const TYPE_FIELDS = { article: ['volume', 'issue', 'pages'], conference: ['pages', 'publisher', 'place'], chapter: ['pages', 'publisher', 'place'], book: ['place', 'edition'], thesis: ['place'], report: ['issue', 'place'] }
const FIELD_LABEL = { volume: 'libVolume', issue: 'libIssue', pages: 'libPages', publisher: 'libPublisher', place: 'libPlace', edition: 'libEdition' }
const IMPORT_TYPES = '.ris,.enw,.nbib,.bib,.xml,.txt'

/** A reference-manager export as text: UTF-8, else UTF-16 by its mark, else GBK (old CNKI and 万方 exports) or Windows-1252 by the look of its bytes. */
async function readExport(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { /* not UTF-8 */ }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  // Chinese text is runs of high bytes; an accented letter in a Western text stands alone between ASCII ones.
  let paired = 0
  let lone = 0
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] < 0x80) continue
    if (bytes[index + 1] >= 0x80) { paired += 1; index += 1 } else lone += 1
  }
  return new TextDecoder(paired >= lone ? 'gb18030' : 'windows-1252').decode(bytes)
}

/** One line under the title: authors (or editors) · venue or publisher · year · site. */
function byline(item, t) {
  if (item.kind === 'concept') return t ? t(`libConcept_${item.conceptType ?? 'topic'}`) : item.conceptType
  const people = item.authors?.length ? item.authors : item.editors ?? []
  const names = people.length > 3 ? `${people.slice(0, 3).join(', ')} et al.` : people.join(', ')
  return [names && !item.authors?.length ? `${names} (ed.)` : names, item.venue ?? item.publisher, item.date?.slice(0, 4), item.site && siteLabel[item.site]].filter(Boolean).join(' · ')
}

function DetailPane({ compact, onClose, title, children }) {
  return compact ? <Modal label={title} onClose={onClose}>{children}</Modal> : children
}

export function Library({ me, config, drafts, setDrafts, libraryView }) {
  const { t, lang } = useI18n()
  const [collections, setCollections] = useState(null)
  const [invitations, setInvitations] = useState([])
  // Hold search terms in memory only for the trip to a paper and back.
  const [saved] = useState(() => {
    const params = new URLSearchParams(location.search)
    const collection = params.get('c')
    if (collection && params.get('item')) return { collection, id: params.get('item'), fromClipper: true }
    const previous = libraryView.current
    return previous?.user === me.user.id && (!collection || previous.collection === collection)
      ? previous : { collection }
  })
  const [current, setCurrent] = useState(saved.collection)
  const restore = useRef(saved.id)
  const [items, setItems] = useState([])
  const [links, setLinks] = useState([])
  const [selected, setSelected] = useState(null)
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 960px)').matches)
  useEffect(() => {
    const screen = matchMedia('(max-width: 960px)')
    const change = () => setCompact(screen.matches)
    screen.addEventListener('change', change)
    return () => screen.removeEventListener('change', change)
  }, [])
  // Each item keeps only the edited fields. A late save may not clear newer typing.
  function updateDraft(id, fields, expected) {
    setDrafts(all => {
      if (expected && all[id] !== expected) return all
      const next = { ...all }
      if (fields && Object.keys(fields).length) next[id] = fields
      else delete next[id]
      return next
    })
  }
  const [query, setQuery] = useState(saved.query ?? '')
  const [kind, setKind] = useState(saved.kind ?? '')
  const [adding, setAdding] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [collectionDialog, setCollectionDialog] = useState(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [newCollection, setNewCollection] = useState(null)
  const [showMembers, setShowMembers] = useState(false)
  const [view, setView] = useState(saved.view ?? 'list')
  const [local, setLocal] = useState({}) // item key → PDF on this computer (desktop app)
  const [features, setFeatures] = useState(null)
  const [sort, setSort] = useState(() => { try { return localStorage.getItem('miraleaf.lib.sort') || 'added' } catch { return 'added' } })
  const [reversed, setReversed] = useState(saved.reversed ?? false)
  function sortBy(key) {
    setReversed(key === sort && !reversed)
    setSort(key)
  }
  const [smart, setSmart] = useState(saved.smart ?? '') // one of the sidebar's ready-made filters: recent, preprint, incomplete, untagged
  const [tag, setTag] = useState(saved.tag ?? '')
  const [folder, setFolder] = useState(saved.folder ?? '')
  const [checked, setChecked] = useState(() => new Set())
  const importInput = useRef(null)
  const addInput = useRef(null)
  const filtered = Boolean(query || smart || tag || kind || folder)
  function resetFilters() {
    setFolder('')
    setQuery('')
    setSmart('')
    setTag('')
    setKind('')
  }
  const searchInput = useRef(null)

  const loadCollections = useCallback(async () => {
    const data = await get('/api/library')
    setCollections(data.collections)
    setInvitations(data.invitations ?? [])
    setFeatures(data.features ? { ...data.features, aiRemaining: data.aiRemaining } : null)
    setCurrent(value => data.collections.some(collection => collection.id === value) ? value : data.personal)
  }, [])
  useEffect(() => { loadCollections().catch(problem => setError(problem.message)) }, [loadCollections])

  const collection = collections?.find(entry => entry.id === current)
  const canEdit = collection && collection.role !== 'viewer'

  const currentCollection = useRef(current)
  const itemRequest = useRef(0)
  const loadItems = useCallback(async () => {
    if (!current || current !== currentCollection.current) return
    const ticket = ++itemRequest.current
    const [list, edges] = await Promise.all([get(`/api/library/collections/${current}/items`), get(`/api/library/collections/${current}/links`)])
    if (ticket !== itemRequest.current || current !== currentCollection.current) return
    setItems(list)
    setLinks(edges)
    if (bridge?.library) bridge.library.status(list.filter(entry => entry.kind !== 'concept').map(entry => entry.key)).then(setLocal).catch(() => {})
  }, [current])
  useEffect(() => {
    currentCollection.current = current
    setItems([])
    setLinks([])
    setSelected(null)
    setShowMembers(false)
    setNotice('')
    setError('')
    setChecked(new Set())
    if (current !== saved.collection) restore.current = null
    if (!restore.current) resetFilters()
    setFiltersOpen(false)
    if (current) history.replaceState(null, '', `/library?c=${current}`)
    loadItems().catch(problem => setError(problem.message))
  }, [current, loadItems])

  const searching = !!query.trim()
  const index = useMemo(() => searching ? items.map(searchText) : null, [items, searching])
  const visible = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    const compare = SORTS[sort] ?? SORTS.added
    return items.filter((item, i) => (!folder || item.folder === folder) && (!kind || item.kind === kind) && (!smart || SMART[smart](item)) && (!tag || item.tags?.includes(tag)) && terms.every(term => index[i].includes(term)))
      .sort(reversed ? (a, b) => compare(b, a) : compare)
  }, [items, query, kind, smart, tag, folder, sort, reversed, index])
  function read(id) {
    libraryView.current = { user: me.user.id, collection: current, id, query, kind, smart, tag, folder, reversed, view, top: window.scrollY }
    navigate(`/library/read/${id}`, { fromLibrary: true })
  }
  useEffect(() => {
    if (!restore.current || !items.length || !collection) return
    restore.current = null
    if (saved.fromClipper) {
      if (!items.some(entry => entry.id === saved.id)) return
      setSelected(saved.id)
    } else window.scrollTo({ top: saved.top, behavior: 'instant' })
    const trigger = document.querySelector(`.lib-row[data-id="${saved.id}"] .open-reader`)
    trigger?.focus({ preventScroll: true })
    trigger?.closest('.lib-row').scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [items, collection, saved])
  const active = items.find(item => item.id === selected)
  const picked = useMemo(() => items.filter(item => checked.has(item.id)), [items, checked])
  useEffect(() => { try { localStorage.setItem('miraleaf.lib.sort', sort) } catch { /* private mode */ } }, [sort])
  // "/" and the project search shortcut both focus the library search.
  useEffect(() => {
    const onKey = event => {
      if (document.querySelector('dialog[open]') || event.defaultPrevented || event.isComposing) return
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') || document.activeElement?.isContentEditable
      if (event.key === 'Escape' && !typing) { setSelected(null); setFiltersOpen(false); return }
      if (event.metaKey || event.ctrlKey ? event.key.toLowerCase() !== 'k' : event.key !== '/' || typing) return
      event.preventDefault()
      searchInput.current?.select()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  /** The collection (or what is shown of it) as a .bib file written for a submission target, saved from the browser. */
  const exportBib = target => {
    if (!target) return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([formatBib(visible, { target })], { type: 'application/x-bibtex;charset=utf-8' }))
    link.download = `${(collection?.personal ? 'library' : collection?.name ?? 'library').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'library'}.bib`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 2000)
  }

  async function add(event) {
    event.preventDefault()
    const draft = fromText(adding)
    if (!draft) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      let item = draft
      if (draft.resolve) {
        try {
          // arXiv ids and DOIs as before; PubMed ids, PMC ids and ISBNs through the lookup that knows them.
          const found = draft.resolve === 'arxiv' || draft.resolve === 'doi'
            ? await post('/api/library/resolve', draft.resolve === 'arxiv' ? { arxiv: draft.ids.arxiv } : { doi: draft.ids.doi })
            : await post('/api/library/lookup', { [draft.resolve]: draft.ids[draft.resolve] })
          item = { ...draft, ...found, ids: { ...draft.ids, ...found.ids } }
        } catch (problem) {
          // Saved anyway with what we know; the metadata can be filled in later or by the clipper.
          setNotice(problem.message)
        }
      }
      const { resolve, ...body } = item
      const result = await followIdentity(await post(`/api/library/collections/${current}/items`, body))
      setAdding('')
      await Promise.all([loadItems(), loadCollections()])
      if (currentCollection.current !== current) return
      setSelected(result.item.id)
      if (!result.created) setNotice(t('libAlready'))
    } catch (problem) { setError(problem.message) } finally { setBusy(false) }
  }

  /** A file exported by a reference manager or a database (RIS, EndNote, PubMed .nbib, BibTeX): its records become items of this collection. */
  async function importFile(file) {
    if (!file) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (file.size > 6_000_000) throw new Error(t('libImportTooBig'))
      const result = await post(`/api/library/collections/${current}/import`, { text: await readExport(file), filename: file.name })
      await Promise.all([loadItems(), loadCollections()])
      if (currentCollection.current !== current) return
      const reasons = ['untitled', 'too-many', 'limit', 'invalid'].map(reason => [reason, result.skipped.filter(entry => entry.reason === reason).length]).filter(([, count]) => count)
      setNotice([
        t('libImportDone').replace('{added}', result.added).replace('{existing}', result.existing),
        result.skipped.length ? `${t('libImportSkipped').replace('{n}', result.skipped.length)}${reasons.map(([reason, count]) => `${t(`libImportSkip_${reason}`)} ${count}`).join(' · ')}` : '',
      ].filter(Boolean).join(' · '))
      if (result.items.length === 1) setSelected(result.items[0])
    } catch (problem) { setError(problem.message) } finally { setBusy(false) }
  }

  async function createCollection(event) {
    event.preventDefault()
    try {
      const { id } = await post('/api/library/collections', { name: newCollection.trim() || t('libUntitled') })
      setNewCollection(null)
      await loadCollections()
      setCurrent(id)
    } catch (problem) { setError(problem.message) }
  }

  // A shared collection is joined by the person asked, never put in their library for them.
  async function answerInvitation(entry, join) {
    try {
      if (join) await post(`/api/library/invitations/${entry.collectionId}/accept`)
      else await del(`/api/library/invitations/${entry.collectionId}`)
      await loadCollections()
      if (join) setCurrent(entry.collectionId)
    } catch (problem) { setError(problem.message) }
  }

  async function deleteCollection() {
    await del(`/api/library/collections/${current}`)
    setCurrent(null)
    await loadCollections()
  }

  return (
    <div className="page library-page">
      <Header me={me} config={config} />
      {collectionDialog === 'batch' && collection && <BatchCollect collection={collection} items={items} onClose={() => setCollectionDialog(null)}
        onSaved={async results => {
          setCollectionDialog(null)
          resetFilters()
          const added = results.filter(r => r.created).length
          setNotice(t('batchNew') + ' ' + added + ' · ' + t('batchMerged') + ' ' + (results.length - added))
          await Promise.all([loadItems(), loadCollections()]).catch(e => setError(e.message))
        }} />}
      {collectionDialog === 'rename' && collection && <NameDialog label={t('rename')} action={t('libSave')} initial={collection.name}
        onClose={() => setCollectionDialog(null)} onSave={async name => { await patch(`/api/library/collections/${current}`, { name }); await loadCollections() }} />}
      {collectionDialog === 'delete' && collection && <ConfirmAction title={t('libDeleteCollection').replace('{name}', collection.name)}
        action={t('delete')} onConfirm={deleteCollection} onClose={() => setCollectionDialog(null)} />}
      <main className="library">
        <button className="library-side-toggle" aria-expanded={filtersOpen} aria-controls="collection-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
          <SlidersHorizontal size={15} />{t('uxFilters')}{invitations.length > 0 && <span className="badge">{invitations.length}</span>}
        </button>
        <aside id="collection-filters" className={`library-side${filtersOpen ? ' expanded' : ''}`}>
          <div className="library-side-head"><LibraryIcon size={16} /><span className="serif big">{t('library')}</span></div>
          {invitations.length > 0 && (
            <div className="library-invites">
              <div className="lib-filters-head"><Users size={11} />{t('libInvitations')}</div>
              {invitations.map(entry => (
                <div key={entry.collectionId} className="library-invite">
                  <span className="grow ellipsis" title={`${entry.name} · ${entry.ownerName} · ${t(entry.role)}`}>{entry.name}<span className="muted small"> · {entry.ownerName}</span></span>
                  <button className="tiny primary" onClick={() => answerInvitation(entry, true)}>{t('libJoin')}</button>
                  <button className="tiny ghost" title={t('libDecline')} onClick={() => answerInvitation(entry, false)}><X size={12} /></button>
                </div>
              ))}
            </div>
          )}
          {collections?.map(entry => (
            <button key={entry.id} className={`library-collection ${entry.id === current ? 'active' : ''}`} aria-pressed={entry.id === current} onClick={() => { setFiltersOpen(false); setCurrent(entry.id) }}>
              <Folder size={15} /><span className="grow ellipsis">{entry.personal ? t('libPersonal') : entry.name}</span>
              {entry.members > 1 && <Users size={12} className="muted" />}
              <span className="muted small">{entry.items}</span>
            </button>
          ))}
          {newCollection === null
            ? <button className="ghost small" onClick={() => setNewCollection('')}><Plus size={14} />{t('libNewCollection')}</button>
            : (
              <form onSubmit={createCollection} className="library-new">
                <input autoFocus className="small" placeholder={t('libCollectionName')} value={newCollection} onChange={event => setNewCollection(event.target.value)} />
                <div className="row gap-s"><button className="primary small">{t('create')}</button><button type="button" className="ghost small" onClick={() => setNewCollection(null)}>{t('cancel')}</button></div>
              </form>
            )}
          {collection && <SideFilters items={items} smart={smart} tag={tag} folder={folder} onFolder={setFolder} onSmart={setSmart} onTag={setTag} />}
          <span className="grow" />
          {bridge?.library && <DesktopStore onChange={loadItems} />}
          {bridge?.library?.zoteroOpen && collection && <ZoteroImport collection={collection} canEdit={canEdit} onChange={async () => { await Promise.all([loadItems(), loadCollections()]) }} />}
          <ClipperCard />
        </aside>

        <section className="library-main">
          {collection && (
            <div className="library-head">
              <div className="grow">
                <h1 className="serif">{collection.personal ? t('libPersonal') : collection.name}</h1>
                <div className="muted small">
                  {collection.personal ? t('libPersonalHint') : `${t('owner')}: ${collection.ownerName} · ${collection.members} ${t('members')}`}
                </div>
              </div>
              <div className="row gap-s">
                {!collection.personal && <button className="small" title={t('libShareHint')} onClick={() => setShowMembers(value => !value)}><Users size={14} />{t('share')}</button>}
                {canEdit && (
                  <>
                    <button className="small" disabled={busy} onClick={() => setCollectionDialog('batch')}><Folder size={14}/>{t('libBatch')}</button>
                    <button className="small" disabled={busy} title="RIS · EndNote · PubMed (.nbib) · BibTeX" onClick={() => importInput.current?.click()}><FileUp size={14} />{t('libImport')}</button>
                    <input ref={importInput} className="library-import-file" type="file" accept={IMPORT_TYPES} hidden onChange={event => { const [file] = event.target.files; event.target.value = ''; importFile(file) }} />
                  </>
                )}
                {/* A .bib of what the list shows, in the conventions of where it will be submitted. */}
                <select className="small library-export" value="" title={`${t('libExport')} BibTeX`} onChange={event => exportBib(event.target.value)}>
                  <option value="">⤓ BibTeX</option>
                  {BIB_TARGETS.map(option => <option key={option.id} value={option.id}>{targetName(option, lang)}</option>)}
                </select>
                <a className="button small ghost" href={`/api/library/collections/${current}/export.jsonld`} title={t('libExportGraph')}>JSON-LD</a>
                {!collection.personal && collection.role === 'owner' && <button className="ghost small" onClick={() => setCollectionDialog('rename')}>{t('rename')}</button>}
                {!collection.personal && collection.role === 'owner' && <button className="ghost small danger" aria-label={t('delete')} onClick={() => setCollectionDialog('delete')}><Trash2 size={14} /></button>}
              </div>
            </div>
          )}
          {showMembers && collection && <Members collection={collection} me={me} onChange={loadCollections} onLeft={() => { setCurrent(null); loadCollections() }} />}
          {canEdit && (
            <form className="library-add" onSubmit={add}>
              <Link2 size={17} className="muted" />
              <input ref={addInput} aria-label={t('libAddHint')} value={adding} onChange={event => setAdding(event.target.value)} placeholder={t('libAddHint')} title={t('libAddPlaceholder')} />
              <button className="primary" disabled={busy || !adding.trim()}><Plus size={15} />{busy ? t('uxSaving') : t('libAdd')}</button>
            </form>
          )}
          {error && <div className="error-box" role="alert">{error}</div>}
          {notice && <div className="notice-box library-notice" role="status"><span className="grow">{notice}</span><button className="ghost tiny" aria-label={t('uxClose')} onClick={() => setNotice('')}><X size={14} /></button></div>}
          <div className="library-filter">
            <div className="library-search">
              <Search size={16} className="muted" />
              <input ref={searchInput} type="search" aria-label={t('libSearch')} aria-keyshortcuts="/ Meta+k Control+k" value={query}
                onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); setQuery('') } }}
                onChange={event => setQuery(event.target.value)} placeholder={t('libSearch')} />
              {query ? <button className="ghost tiny" aria-label={t('uxClear')} onClick={() => { setQuery(''); searchInput.current.focus() }}><X size={14} /></button> : <kbd>/</kbd>}
            </div>
            <div className="segmented">
              {[['list', 'list', List], ['table', 'libCompare', Table2], ['graph', 'graph', Network], ['map', 'libPaperMap', Waypoints]].map(([id, key, Icon]) =>
                <button key={id} className={view === id ? 'on' : ''} title={t(key)} aria-label={t(key)} aria-pressed={view === id} onClick={() => setView(id)}>
                  <Icon size={15} /><span>{t(key)}</span>
                </button>)}
            </div>
          </div>
          <div className="library-kinds">
            {['', ...ITEM_KINDS].map(value => (
              <button key={value || 'all'} aria-pressed={kind === value} className={`chip-button ${kind === value ? 'active' : ''}`} onClick={() => setKind(value)}>
                {t(value ? `libKind_${value}` : 'libAll')}
              </button>
            ))}
            {folder && <button className="chip accent lib-active-filter" onClick={() => setFolder('')}>{folder} <X size={11}/></button>}
            {(smart || tag) && <button className="chip accent lib-active-filter" onClick={() => { setSmart(''); setTag('') }}>{tag || t(`libFilter${smart[0].toUpperCase()}${smart.slice(1)}`)} <X size={11} /></button>}
            {filtered && <button className="ghost small" onClick={resetFilters}>{t('uxReset')}</button>}
          </div>
          {picked.length > 0 && view === 'list' && (
            <BulkBar items={picked} collections={collections ?? []} collectionId={current} canEdit={canEdit} onClear={() => setChecked(new Set())}
              onChanged={async () => { await Promise.all([loadItems(), loadCollections()]) }} onNotice={setNotice} onError={setError} />
          )}
          <div className="library-body">
            {view === 'map' ? <PaperMap key={current} collection={collection} items={items} filteredItems={filtered ? visible : null} local={local} selected={selected} onSelect={setSelected} canEdit={canEdit} onChanged={loadItems} onError={setError} />
            : view === 'table' ? <AspectTable collection={collection} items={visible} selected={selected} onSelect={setSelected} canEdit={canEdit} onAspects={loadCollections} onError={setError} />
            : view === 'graph' ? <LibraryGraph items={visible} links={links} aspects={collection?.aspects ?? []} selected={selected} onSelect={setSelected} t={t} /> : (
            <LibraryTable onRead={read}
              onReset={filtered ? resetFilters : canEdit ? () => addInput.current?.focus() : null} filtered={filtered}
              drafts={drafts} items={visible} selected={selected} onSelect={setSelected} checked={checked} onChecked={setChecked} sort={sort} reversed={reversed} onSort={sortBy} local={local}
              empty={collections ? (items.length === 0 && !filtered ? t('libEmpty') : t('refsNoMatch')) : ''} />
            )}
            {active && (
              <DetailPane compact={compact} title={active.title} onClose={() => setSelected(null)}>
              <ItemDetail onRead={read} compact={compact} onClose={() => setSelected(null)} draft={drafts[active.id]}
                updateDraft={(fields, expected) => updateDraft(active.id, fields, expected)} key={active.id} item={active} items={items} links={links} collections={collections} aspects={collection?.aspects ?? []} extraction={features?.extractions ? { ...features.extractions, aiRemaining: features.aiRemaining } : null} onUsage={loadCollections} canEdit={canEdit} localPdf={local[active.key]}
                onLocal={async () => bridge?.library && setLocal(await bridge.library.status(items.filter(entry => entry.kind !== 'concept').map(entry => entry.key)))}
                onChanged={async () => { await Promise.all([loadItems(), loadCollections()]) }}
                onDeleted={async () => { updateDraft(active.id, null); setSelected(null); await Promise.all([loadItems(), loadCollections()]) }}
                onError={setError} onNotice={setNotice} />
              </DetailPane>
            )}
          </div>
        </section>
      </main>
    </div>
  )
}

function ItemDetail({ onRead, compact, onClose, draft, updateDraft, item, items, links, collections, aspects, extraction, onUsage, canEdit, localPdf, onLocal, onChanged, onDeleted, onError, onNotice }) {
  const { t } = useI18n()
  const initial = {
    kind: item.kind, title: item.title, authors: (item.authors ?? []).join('; '), date: item.date ?? '', venue: item.venue ?? '',
    url: item.url ?? '', tags: (item.tags ?? []).join(', '), note: item.note ?? '', folder: item.folder ?? '',
    type: item.type ?? '', publisher: item.publisher ?? '', volume: item.volume ?? '', issue: item.issue ?? '', pages: item.pages ?? '', place: item.place ?? '', edition: item.edition ?? '',
  }
  const form = { ...initial, ...draft }
  const dirty = Boolean(draft)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [linkForm, setLinkForm] = useState({ kind: 'related', to: '' })
  function set(field, value) {
    setSaved(false)
    setSaveError('')
    const fields = { ...draft, [field]: value }
    if (value === initial[field]) delete fields[field]
    updateDraft(fields)
  }
  const others = items.filter(other => other.id !== item.id)
  const titleOf = itemId => items.find(other => other.id === itemId)?.title ?? '?'
  const related = links.filter(edge => edge.from === item.id || edge.to === item.id)

  async function save() {
    if (saving || !form.title.trim() || !canEdit) return false
    setSaving(true)
    setSaveError('')
    try {
      // A new title can be a new identity (an item with no DOI, arXiv id or link): the PDF on this computer follows it.
      await followIdentity(await patch(`/api/library/items/${item.id}`, {
        kind: form.kind, title: form.title.trim(), authors: form.authors.split(/[;；\n]/).map(name => name.trim()).filter(Boolean),
        date: form.date.trim(), venue: form.venue.trim(), url: form.url.trim(),
        folder: form.folder.trim(),
        tags: form.tags.split(/[,，\n]/).map(tag => tag.trim().replace(/^#/, '')).filter(Boolean), note: form.note,
        // Only a paper has a type and what goes with it; an empty value clears the field.
        ...(form.kind === 'paper' ? { type: form.type, publisher: form.publisher.trim(), volume: form.volume.trim(), issue: form.issue.trim(), pages: form.pages.trim(), place: form.place.trim(), edition: form.edition.trim() } : {}),
      }))
      await onChanged()
      updateDraft(null, draft)
      setSaved(true)
      return true
    } catch (problem) { setSaveError(problem.message); return false }
    finally { setSaving(false) }
  }

  const [deleting, setDeleting] = useState(false)

  async function copyTo(collectionId) {
    if (!collectionId) return
    try {
      const result = await post(`/api/library/items/${item.id}/copy`, { collectionId })
      onNotice(result.created ? t('libCopied') : t('libAlready'))
      onChanged()
    } catch (problem) { onError(problem.message) }
  }

  async function addLink(event) {
    event.preventDefault()
    if (!linkForm.to) return
    try { await post(`/api/library/collections/${item.collectionId}/links`, { kind: linkForm.kind, from: item.id, to: linkForm.to }); setLinkForm({ ...linkForm, to: '' }); onChanged() } catch (problem) { onError(problem.message) }
  }

  async function removeLink(edge) {
    try { await del(`/api/library/collections/${item.collectionId}/links`, { kind: edge.kind, from: edge.from, to: edge.to }); onChanged() } catch (problem) { onError(problem.message) }
  }

  const readOnly = !canEdit || saving
  // A paper saved before types existed shows its volume, issue and pages if it has any.
  const typeFields = form.kind !== 'paper' ? null : TYPE_FIELDS[form.type] ?? (item.volume || item.issue || item.pages ? TYPE_FIELDS.article : null)
  return (
    <aside className="library-detail card" onKeyDown={event => {
      if (canEdit && dirty && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save() }
    }}>
      {deleting && <ConfirmAction title={t('libDeleteItem')} detail={item.title} action={t('delete')} onClose={() => setDeleting(false)}
        onConfirm={async () => { await del(`/api/library/items/${item.id}`); await onDeleted() }} />}
      <button className="ghost library-back" onClick={onClose}><X size={15} />{t('uxBackList')}</button>
      <div className="row gap-s library-detail-head">
        <select className="small" value={form.kind} disabled={readOnly} onChange={event => set('kind', event.target.value)}>
          {ITEM_KINDS.map(value => <option key={value} value={value}>{t(`libOne_${value}`)}</option>)}
        </select>
        {form.kind === 'paper' && (
          <select className="small library-type" value={form.type} disabled={readOnly} title={t('libType')} onChange={event => set('type', event.target.value)}>
            <option value="">—</option>
            {PAPER_TYPES.map(value => <option key={value} value={value}>{t(`libType_${value}`)}</option>)}
          </select>
        )}
        {item.site && <span className="chip">{siteLabel[item.site] ?? item.site}</span>}
        {/* The two buttons keep together when the line is too short for everything. */}
        <span className="row gap-s library-detail-actions">
          {item.kind !== 'concept' && <button className="small primary" disabled={saving || (dirty && !form.title.trim())} onClick={async () => { if (!dirty || await save()) onRead(item.id) }}><BookOpenText size={14} />{dirty ? t('uxSaveRead') : t('libRead')}</button>}
          {item.url && <a className="button small ghost" href={item.url} target="_blank" rel="noreferrer noopener"><ExternalLink size={14} />{t('open')}</a>}
        </span>
      </div>
      {form.kind === 'concept' && (
        <select className="small" value={item.conceptType ?? 'topic'} disabled={readOnly} onChange={async event => { await patch(`/api/library/items/${item.id}`, { conceptType: event.target.value }); onChanged() }}>
          {CONCEPT_TYPES.map(value => <option key={value} value={value}>{t(`libConcept_${value}`)}</option>)}
        </select>
      )}
      {bridge?.library && item.kind !== 'concept' && <LocalPdf item={item} local={localPdf} onChange={onLocal} onError={onError} />}
      <textarea aria-label={t('libColTitle')} className="library-title-input serif" rows={2} value={form.title} readOnly={readOnly} onChange={event => set('title', event.target.value)} />
      {item.kind !== 'concept' && <CiteCard item={item} canEdit={canEdit} onChanged={onChanged} onNotice={onNotice} onError={onError} />}
      <label>{t('libAuthors')}<input value={form.authors} readOnly={readOnly} onChange={event => set('authors', event.target.value)} /></label>
      <div className="row gap">
        {/* A book, a thesis and a report come from a publisher, a school, an institution; everything else appeared somewhere. */}
        {form.kind === 'paper' && PUBLISHED_BY[form.type]
          ? <label className="grow">{t(PUBLISHED_BY[form.type])}<input value={form.publisher} readOnly={readOnly} onChange={event => set('publisher', event.target.value)} /></label>
          : <label className="grow">{t(form.kind === 'paper' && form.type === 'chapter' ? 'libBook' : 'libVenue')}<input value={form.venue} readOnly={readOnly} onChange={event => set('venue', event.target.value)} /></label>}
        <label style={{ width: 120 }}>{t('libDate')}<input value={form.date} readOnly={readOnly} onChange={event => set('date', event.target.value)} /></label>
      </div>
      {typeFields && (
        <div className="row gap library-type-fields">
          {typeFields.map(field => (
            <label key={field} className={field === 'publisher' ? 'grow' : ''} style={field === 'publisher' ? undefined : { width: field === 'place' ? 130 : 84 }}>
              {t(FIELD_LABEL[field])}<input value={form[field]} readOnly={readOnly} onChange={event => set(field, event.target.value)} />
            </label>
          ))}
        </div>
      )}
      <label>URL<input value={form.url} readOnly={readOnly} onChange={event => set('url', event.target.value)} /></label>
      {(item.ids?.doi || item.ids?.arxiv || item.ids?.pmid || item.ids?.pmcid || item.ids?.isbn || item.pdfUrl) && (
        <div className="row gap-s wrap small">
          {item.ids?.doi && <a className="chip" href={`https://doi.org/${item.ids.doi}`} target="_blank" rel="noreferrer noopener">doi:{item.ids.doi}</a>}
          {item.ids?.arxiv && <a className="chip" href={`https://arxiv.org/abs/${item.ids.arxiv}`} target="_blank" rel="noreferrer noopener">arXiv:{item.ids.arxiv}</a>}
          {item.ids?.pmid && <a className="chip" href={`https://pubmed.ncbi.nlm.nih.gov/${item.ids.pmid}/`} target="_blank" rel="noreferrer noopener">PMID:{item.ids.pmid}</a>}
          {item.ids?.pmcid && <a className="chip" href={`https://pmc.ncbi.nlm.nih.gov/articles/${item.ids.pmcid}/`} target="_blank" rel="noreferrer noopener">{item.ids.pmcid}</a>}
          {item.ids?.isbn && <span className="chip">ISBN {item.ids.isbn}</span>}
          {item.pdfUrl && <span className="chip" title={item.pdfUrl}>PDF · {t('libPdfLocal')}</span>}
        </div>
      )}
      <ClippedContent item={item} />
      <label>{t('libTags')}<input value={form.tags} readOnly={readOnly} placeholder="nlp, agents" onChange={event => set('tags', event.target.value)} /></label>
      <label>{t('libFolder')}<input list="library-folders" value={form.folder} maxLength={80} readOnly={readOnly} onChange={event => set('folder', event.target.value)} /></label>
      <datalist id="library-folders">{[...new Set(items.map(i => i.folder).filter(Boolean))].map(name => <option key={name} value={name}/>)}</datalist>
      <label>{t('libNote')}<textarea rows={4} value={form.note} readOnly={readOnly} onChange={event => set('note', event.target.value)} /></label>
      {canEdit && (
        <div className="library-save">
          {saveError && <div role="alert" className="error-box small">{saveError}</div>}
          <div className="row gap-s wrap">
            <button className="primary small" disabled={!dirty || saving || !form.title.trim()} onClick={save}>{saving ? t('uxSaving') : t('libSave')}</button>
            <span className="small muted" role="status">{dirty ? t('uxUnsaved') : saved ? t('uxSaved') : ''}</span>
            {dirty && <button className="tiny ghost" disabled={saving} onClick={() => { updateDraft(null); setSaveError('') }}>{t('uxDiscard')}</button>}
            <span className="grow" />
            <button className="ghost small danger" disabled={saving} onClick={() => setDeleting(true)}><Trash2 size={14} />{t('delete')}</button>
          </div>
        </div>
      )}

      {item.kind !== 'concept' && <Facets item={item} aspects={aspects} />}
      {canEdit && item.kind !== 'concept' && <Suggestions key={`s-${item.id}`} item={item} extraction={extraction} onApplied={onChanged} onUsed={onUsage} onError={onError} />}

      <div className="library-section">
        <div className="small strong"><Link2 size={13} /> {t('libRelations')}</div>
        {related.length === 0 && <div className="muted small">{t('libNoRelations')}</div>}
        {related.map(edge => (
          <div key={`${edge.kind}${edge.from}${edge.to}`} className="row gap-s small library-relation">
            {edge.from === item.id
              ? <><span className="chip accent">{t(`libLink_${edge.kind}`)}</span><span className="grow ellipsis">{titleOf(edge.to)}</span></>
              : <><span className="grow ellipsis">{titleOf(edge.from)}</span><span className="chip accent">{t(`libLink_${edge.kind}`)}</span><span className="muted">{t('libThis')}</span></>}
            {canEdit && <button className="ghost tiny" onClick={() => removeLink(edge)}><X size={12} /></button>}
          </div>
        ))}
        {canEdit && others.length > 0 && (
          <form className="row gap-s" onSubmit={addLink}>
            <select className="small" value={linkForm.kind} onChange={event => setLinkForm({ ...linkForm, kind: event.target.value })}>
              {LINK_KINDS.map(value => <option key={value} value={value}>{t(`libLink_${value}`)}</option>)}
            </select>
            <select className="small grow" value={linkForm.to} onChange={event => setLinkForm({ ...linkForm, to: event.target.value })}>
              <option value="">—</option>
              {others.map(other => <option key={other.id} value={other.id}>{other.title.slice(0, 80)}</option>)}
            </select>
            <button className="small" disabled={!linkForm.to}>{t('link')}</button>
          </form>
        )}
      </div>

      {collections.filter(entry => entry.id !== item.collectionId && entry.role !== 'viewer').length > 0 && (
        <div className="library-section row gap-s small">
          <Copy size={13} />{t('libCopyTo')}
          <select className="small grow" value="" onChange={event => copyTo(event.target.value)}>
            <option value="">—</option>
            {collections.filter(entry => entry.id !== item.collectionId && entry.role !== 'viewer').map(entry => <option key={entry.id} value={entry.id}>{entry.personal ? t('libPersonal') : entry.name}</option>)}
          </select>
        </div>
      )}
      <div className="muted small">{t('libAddedBy').replace('{name}', item.addedByName ?? '—')}</div>
    </aside>
  )
}

function Members({ collection, me, onChange, onLeft }) {
  const { t, lang } = useI18n()
  const [members, setMembers] = useState([])
  const [form, setForm] = useState({ email: '', role: 'editor' })
  const [error, setError] = useState('')
  const load = useCallback(() => get(`/api/library/collections/${collection.id}/members`).then(setMembers).catch(problem => setError(problem.message)), [collection.id])
  useEffect(() => { load() }, [load])
  const owner = collection.role === 'owner'

  async function add(event) {
    event.preventDefault()
    setError('')
    try { await post(`/api/library/collections/${collection.id}/members`, { ...form, language: lang }); setForm({ ...form, email: '' }); load(); onChange() } catch (problem) { setError(problem.message) }
  }
  async function remove(userId) {
    try {
      await del(`/api/library/collections/${collection.id}/members/${userId}`)
      if (userId === me.user.id) return onLeft()
      load(); onChange()
    } catch (problem) { setError(problem.message) }
  }

  return (
    <div className="card library-members">
      <p className="muted small">{t('libShareWhat')}</p>
      <table className="mini-table"><tbody>
        {members.map(member => (
          <tr key={member.id}>
            <td>{member.name}</td><td className="muted small">{member.email}</td>
            <td><span className={`role-pill ${member.role === 'owner' ? 'owner' : ''}`}>{t(member.role)}</span>{member.pending && <span className="muted small"> · {t('libPending')}</span>}</td>
            <td>{member.role !== 'owner' && (owner || member.id === me.user.id) && <button className="ghost small danger" onClick={() => remove(member.id)}>{member.id === me.user.id ? t('libLeave') : <Trash2 size={14} />}</button>}</td>
          </tr>
        ))}
      </tbody></table>
      {owner && (
        <form className="row gap-s" onSubmit={add}>
          <input className="grow" type="email" placeholder={t('email')} value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} />
          <select value={form.role} onChange={event => setForm({ ...form, role: event.target.value })}>
            <option value="editor">{t('editor')}</option><option value="viewer">{t('viewer')}</option>
          </select>
          <button className="primary" disabled={!form.email}>{t('libInvite')}</button>
        </form>
      )}
      {error && <div className="error-box">{error}</div>}
    </div>
  )
}

/** The PDF of an item on this computer (desktop app): download from the source, import a file, show in folder. */
function LocalPdf({ item, local, onChange, onError }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const run = async action => {
    setBusy(true)
    try {
      const result = await action()
      if (result && result.ok === false) onError(result.error)
      // A PDF now on this computer: read its reference list for the paper map.
      if (result?.ok && result.url) await readPdf(result.url).then(read => saveReferences(item.id, read.references)).catch(() => {})
      await onChange()
    } finally { setBusy(false) }
  }
  if (local) return (
    <div className="row gap-s small library-local">
      <HardDrive size={13} /><span className="grow">{t('libPdfHere')} · {(local.size / 1048576).toFixed(1)} MB</span>
      <button className="ghost tiny" onClick={() => bridge.library.reveal(item.key)}>{t('libReveal')}</button>
    </div>
  )
  return (
    <div className="row gap-s small library-local">
      <HardDrive size={13} className="muted" /><span className="grow muted">{t('libNoPdfHere')}</span>
      {item.pdfUrl && <button className="tiny" disabled={busy} onClick={() => run(() => bridge.library.fetch(item.key, item.pdfUrl))}><CloudDownload size={12} />{busy ? t('libDownloading') : t('libDownloadPdf')}</button>}
      <button className="tiny" disabled={busy} onClick={() => run(() => bridge.library.import(item.key))}>{t('libImportPdf')}</button>
    </div>
  )
}

/**
 * AI reading of one source against the collection's aspects (comparison-table
 * columns) plus free concepts and links. Reads the full text when a PDF is at
 * hand — the desktop app's local copy, the reader's open document, or a file
 * picked here (read in this browser, not uploaded) — otherwise the abstract.
 * Each answer shows its evidence; quotes not found in the text are flagged.
 */
export function Suggestions({ item, extraction = null, onApplied, onUsed = null, onError, getText = null }) {
  const extractionLimit = slot('extractionLimit')
  const { t, lang } = useI18n()
  const [state, setState] = useState(null) // null | 'choose' | 'loading' | result
  const [chosen, setChosen] = useState(new Set())
  const fileInput = useRef(null)

  async function run(text) {
    setState('loading')
    try {
      const result = await post(`/api/library/items/${item.id}/extract`, { ...(text ? { context: text } : {}), language: lang })
      setState(result)
      // A usage policy that counts papers read has counted this one, whether or not the suggestions are kept.
      onUsed?.()
      setChosen(new Set([
        ...result.facets.filter(facet => facet.stated).map(facet => `f:${facet.key}`),
        ...result.facets.flatMap(facet => facet.concepts.filter(concept => !concept.linked).map(concept => `c:${facet.key}:${concept.name}`)),
        ...result.concepts.filter(concept => !concept.linked).map(concept => `c::${concept.name}`),
        ...result.links.filter(link => !link.linked).map(link => `l:${link.kind}:${link.to}`),
      ]))
    } catch (problem) {
      setState(null)
      onError(problem.message)
    }
  }

  async function start() {
    setState('loading')
    let read = null
    try {
      if (getText) read = await getText()
      else if (bridge?.library) {
        const local = await bridge.library.open(item.key)
        if (local) read = await readPdf(local.url)
      }
    } catch (problem) { onError(problem.message) }
    if (read?.text) {
      // The reference list comes along for free (no model call): it feeds the paper map.
      saveReferences(item.id, read.references)
      return run(read.text)
    }
    setState('choose')
  }

  async function apply() {
    try {
      await post(`/api/library/items/${item.id}/extract/apply`, {
        facets: state.facets.filter(facet => chosen.has(`f:${facet.key}`)).map(facet => ({
          key: facet.key, summary: facet.summary, stated: facet.stated, evidence: facet.evidence,
          concepts: facet.concepts.filter(concept => chosen.has(`c:${facet.key}:${concept.name}`)).map(({ name, type, family }) => ({ name, type, ...(family ? { family } : {}) })),
        })),
        concepts: state.concepts.filter(concept => chosen.has(`c::${concept.name}`)).map(({ name, type, relation, family }) => ({ name, type, relation, ...(family ? { family } : {}) })),
        links: state.links.filter(link => chosen.has(`l:${link.kind}:${link.to}`)).map(({ kind, to }) => ({ kind, to })),
      })
      setState(null)
      onApplied()
    } catch (problem) { onError(problem.message) }
  }
  const toggle = key => setChosen(old => { const next = new Set(old); next.has(key) ? next.delete(key) : next.add(key); return next })
  const concept = (scope, entry) => (
    <label key={`${scope}:${entry.name}`} className="library-check">
      <input type="checkbox" checked={chosen.has(`c:${scope}:${entry.name}`)} disabled={entry.linked} onChange={() => toggle(`c:${scope}:${entry.name}`)} />
      <span className="chip accent">{t(`libLink_${entry.relation}`)}</span>
      <span className="grow">{entry.name}</span>
      <span className="muted">{t(`libConcept_${entry.type}`)}{entry.existingId ? ' ✓' : ''}</span>
    </label>
  )

  // A deployment that limits full-paper reading (web/src/plugins.js) may say so here, or hold the button back.
  const limit = extractionLimit?.({ item, extraction, t }) ?? null
  if (!state && limit?.blocked) return limit.blocked
  if (!state) return (
    <div className="library-section">
      <button className="small" onClick={start}><Sparkles size={13} />{t('libSuggest')}</button>
      {limit?.note}
      {extraction && <span className="small muted">{t('libExtractCost')}{Number.isFinite(extraction.aiRemaining) ? ` · ${t('libAiLeft').replace('{n}', kTokens(extraction.aiRemaining).replace(/k$/, ''))}` : ''}</span>}
    </div>
  )
  if (state === 'loading') return <div className="library-section muted small">{t('libReadingPaper')}</div>
  if (state === 'choose') return (
    <div className="library-section">
      <p className="small muted">{t('libNeedFullText')}</p>
      <div className="row gap-s wrap">
        <button className="small primary" onClick={() => fileInput.current?.click()}><FileUp size={13} />{t('libPickPdf')}</button>
        <button className="small" onClick={() => run(null)}>{t('libAbstractOnly')}</button>
        <button className="ghost small" onClick={() => setState(null)}>{t('cancel')}</button>
      </div>
      <input ref={fileInput} type="file" accept="application/pdf,.pdf" hidden onChange={async event => {
        const file = event.target.files?.[0]
        if (!file) return
        setState('loading')
        try { const read = await readPdf(file); saveReferences(item.id, read.references); run(read.text) } catch (problem) { setState(null); onError(problem.message) }
      }} />
    </div>
  )
  return (
    <div className="library-section library-suggest">
      <div className="small strong"><Sparkles size={13} /> {t('libSuggested')}</div>
      <div className={`small ${state.source === 'fulltext' ? 'muted' : 'notice-box'}`}>{state.source === 'fulltext' ? t('libReadFull').replace('{n}', Math.round(state.characters / 1000)) : t('libReadAbstract')}</div>
      {Number.isFinite(state.cost) && <div className="small muted">{t('libExtractSpent').replace('{n}', kTokens(state.cost))}</div>}
      {state.facets.map(facet => (
        <div key={facet.key} className={`library-facet ${facet.stated ? '' : 'unstated'}`}>
          <label className="library-check strong">
            <input type="checkbox" checked={chosen.has(`f:${facet.key}`)} onChange={() => toggle(`f:${facet.key}`)} />
            <span className="grow">{facet.label}</span>
            {!facet.stated && <span className="muted">{t('libNotStated')}</span>}
          </label>
          <div className="small">{facet.summary || '—'}</div>
          <Evidence list={facet.evidence} />
          {facet.concepts.map(entry => concept(facet.key, entry))}
        </div>
      ))}
      {state.concepts.length > 0 && <div className="small muted">{t('libOtherConcepts')}</div>}
      {state.concepts.map(entry => concept('', entry))}
      {state.links.map(link => (
        <label key={`l:${link.kind}:${link.to}`} className="library-check" title={link.why}>
          <input type="checkbox" checked={chosen.has(`l:${link.kind}:${link.to}`)} disabled={link.linked} onChange={() => toggle(`l:${link.kind}:${link.to}`)} />
          <span className="chip accent">{t(`libLink_${link.kind}`)}</span><span className="grow ellipsis">{link.title}</span>
        </label>
      ))}
      <div className="row gap-s">
        <button className="primary small" disabled={!chosen.size} onClick={apply}><Check size={13} />{t('libApply')}</button>
        <button className="ghost small" onClick={() => setState(null)}>{t('cancel')}</button>
      </div>
    </div>
  )
}

/** Quotes backing an answer, with their page; a quote the server could not find in the text is marked. */
export function Evidence({ list, onPage }) {
  const { t } = useI18n()
  if (!list?.length) return null
  return (
    <ul className="library-evidence">
      {list.map((quote, index) => (
        <li key={index} className={quote.verified ? (quote.match === 'close' ? 'close' : '') : 'unverified'} title={quote.verified ? t(quote.match === 'close' ? 'libQuoteClose' : 'libQuoteFound') : t('libQuoteMissing')}>
          {onPage && quote.page ? <button className="link small" onClick={() => onPage(quote.page)}>p. {quote.page}</button> : <span className="muted">{quote.page ? `p. ${quote.page}` : '—'}</span>}
          <span className="muted">{quote.verified ? (quote.match === 'close' ? ' ≈' : ' ✓') : ' ⚠'}</span> “{quote.quote}”
        </li>
      ))}
    </ul>
  )
}

/** The answers stored on an item, one per aspect of its collection. */
function Facets({ item, aspects }) {
  const { t } = useI18n()
  const facets = item.facets ?? {}
  const shown = aspects.filter(aspect => facets[aspect.key])
  if (!shown.length) return null
  return (
    <div className="library-section">
      <div className="small strong"><TableProperties size={13} /> {t('libFacets')}</div>
      {shown.map(aspect => {
        const facet = facets[aspect.key]
        return (
          <div key={aspect.key} className={`library-facet ${facet.stated ? '' : 'unstated'}`}>
            <div className="small strong">{aspect.label}</div>
            <div className="small">{facet.summary}</div>
            {facet.concepts?.length > 0 && <div className="row gap-s wrap">{facet.concepts.map(name => <span key={name} className="chip">{name}</span>)}</div>}
            <Evidence list={facet.evidence} />
          </div>
        )
      })}
    </div>
  )
}

/** Desktop app: where library PDFs live on this computer, and how they sync (a synced folder or WebDAV). */
function DesktopStore({ onChange }) {
  const { t } = useI18n()
  const [info, setInfo] = useState(null)
  const [form, setForm] = useState(null)
  const [status, setStatus] = useState('')
  useEffect(() => { bridge.library.settings().then(setInfo) }, [])
  if (!info) return null
  const configure = async next => {
    setStatus('')
    try { setInfo(await bridge.library.configure(next)); setForm(null); onChange() } catch (problem) { setStatus(problem.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')) }
  }
  return (
    <div className="library-clipper library-store">
      <div className="small strong" title={t('libStoreHint')}><HardDrive size={13} /> {t('libThisComputer')}</div>
      <div className="small ellipsis" title={info.dir}><code>{info.dir}</code></div>
      <div className="row gap-s wrap">
        <button className="tiny" onClick={() => configure({ pickDir: true })}>{t('libChangeFolder')}</button>
        {info.custom && <button className="ghost tiny" onClick={() => configure({ resetDir: true })}>{t('libDefaultFolder')}</button>}
      </div>
      {info.webdav && !form && (
        <div className="row gap-s small">
          <span className="grow ellipsis" title={info.webdav.url}>WebDAV · {new URL(info.webdav.url).host}</span>
          <button className="tiny" onClick={async () => { setStatus(t('libSyncing')); const result = await bridge.library.sync(); setStatus(result.ok ? t('libSynced').replace('{up}', result.pushed).replace('{down}', result.pulled) : result.error); onChange() }}><RefreshCw size={11} />{t('libSyncNow')}</button>
        </div>
      )}
      {!form && <button className="ghost tiny" onClick={() => setForm({ url: info.webdav?.url ?? '', username: info.webdav?.username ?? '', password: '' })}>{info.webdav ? t('libWebdavEdit') : t('libWebdavSetup')}</button>}
      {form && (
        <form className="library-new" onSubmit={event => { event.preventDefault(); configure({ webdav: form.url ? { url: form.url, username: form.username, ...(form.password ? { password: form.password } : {}) } : null }) }}>
          <input className="small" placeholder="https://dav.jianguoyun.com/dav/Miraleaf/" value={form.url} onChange={event => setForm({ ...form, url: event.target.value })} />
          <input className="small" placeholder={t('libWebdavUser')} value={form.username} onChange={event => setForm({ ...form, username: event.target.value })} />
          <input className="small" type="password" placeholder={info.webdav?.hasPassword ? '••••••' : t('password')} value={form.password} onChange={event => setForm({ ...form, password: event.target.value })} />
          <div className="row gap-s"><button className="primary tiny">{t('libSave')}</button><button type="button" className="ghost tiny" onClick={() => setForm(null)}>{t('cancel')}</button></div>
        </form>
      )}
      {status && <p className="small muted">{status}</p>}
    </div>
  )
}

/** The text of a PDF's first page (where arXiv stamps its id and journals print the DOI). */
async function firstPageText(url) {
  const task = pdfSource(url)
  try {
    const doc = await task.promise
    const content = await (await doc.getPage(1)).getTextContent()
    return content.items.map(entry => entry.str + (entry.hasEOL ? '\n' : ' ')).join('')
  } finally { task.destroy?.() }
}

/**
 * An item completed from its PDF's first page: the arXiv stamp or a DOI there, resolved through the server. A DOI can be
 * another paper's (a cited one), so it is kept only when the titles agree; arXiv's stamp is the paper's own, so it is also
 * kept when the title we have says nothing (`trustArxiv`: a bare file name).
 */
async function completeFromPdf(hash, item, trustArxiv) {
  try {
    const named = normalizeArxiv(item.title) // a file saved as "1706.90417.pdf"
    const ids = named ? { arxiv: named, doi: null } : paperIdsInText(await firstPageText(`miraleaf-library://pdf/${hash}.pdf`))
    const resolved = ids.arxiv || ids.doi ? await post('/api/library/resolve', ids.arxiv ? { arxiv: ids.arxiv } : { doi: ids.doi }) : null
    const agrees = resolved?.title && (titleOverlap(resolved.title, item.title) >= 0.6 || (ids.arxiv && (named || trustArxiv)))
    return agrees ? { ...item, ...resolved, kind: 'paper', ...(item.tags ? { tags: item.tags } : {}) } : item
  } catch { return item }
}

/**
 * Desktop app: import the PDFs of a Zotero WebDAV folder into the current
 * collection. The folder is only read. Each PDF becomes an item named from its
 * file name ("Author - Year - Title.pdf"), completed from arXiv or Crossref
 * when its first page carries an arXiv id or a DOI whose title matches.
 */
function ZoteroImport({ collection, canEdit, onChange }) {
  const { t } = useI18n()
  const [mode, setMode] = useState(null) // 'local' (Zotero's folder on this computer) or 'webdav'
  const [form, setForm] = useState(null)
  const [folder, setFolder] = useState(null) // { url, attachments }
  const [progress, setProgress] = useState(null) // { done, total, created, updated, skipped, failed: [] }
  const [status, setStatus] = useState('')
  const [running, setRunning] = useState(false)
  const stop = useRef(false)
  const clean = message => String(message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

  async function open(event) {
    event.preventDefault()
    setStatus(t('libZoteroListing'))
    try {
      setFolder(await bridge.library.zoteroOpen({ url: form.url, username: form.username, password: form.password || undefined }))
      setStatus('')
    } catch (problem) { setStatus(clean(problem.message)) }
  }

  async function openLocal(options = {}) {
    setMode('local')
    setStatus(t('libZoteroListing'))
    try {
      const opened = await bridge.library.zoteroLocalOpen(options)
      if (!opened) { setMode(null); setStatus(''); return }
      setFolder(opened)
      setStatus('')
    } catch (problem) { setStatus(clean(problem.message)) }
  }

  // Zotero's own database: full metadata; the PDF is cloned into the store once the item exists.
  async function importLocal(attachment, counts) {
    const entry = await bridge.library.zoteroLocalItem(attachment.key)
    if (!entry.ok) { counts.failed.push(`${attachment.key}: ${entry.error}`); return }
    let item = entry.item
    if (entry.loose) {
      const put = await bridge.library.zoteroLocalPut(attachment.key)
      if (put.ok) item = await completeFromPdf(put.hash, item, true)
    }
    const result = await followIdentity(await post(`/api/library/collections/${collection.id}/items`, item))
    const attached = await bridge.library.zoteroLocalAttach(attachment.key, result.item.key)
    if (!attached.ok) { counts.failed.push(`${entry.item.title.slice(0, 60)}: ${attached.error}`); return }
    if (!attached.attached) counts.skipped += 1
    if (result.created) counts.created += 1
    else counts.updated += 1
  }

  async function importOne(attachment, counts) {
    const fetched = await bridge.library.zoteroFetch(attachment.key)
    // The WebDAV server limiting requests stops the run; what is done is kept, and the next run continues from there.
    if (!fetched.ok && fetched.busy) throw Object.assign(new Error(fetched.error), { fatal: true })
    if (!fetched.ok) { counts.failed.push(`${attachment.key}: ${fetched.error}`); return }
    if (fetched.skipped) { counts.skipped += 1; return }
    if (fetched.snapshot) {
      // A saved paper page (arXiv abstract, a publisher): an item from its arXiv id or DOI, else its own metadata; no PDF.
      const page = snapshotPaper(fetched.snapshot)
      let item = page.arxiv || page.doi ? await post('/api/library/resolve', page.arxiv ? { arxiv: page.arxiv } : { doi: page.doi }).catch(() => null) : null
      if (!item?.title && page.url && page.metas.citation_title) item = fromPage({ url: page.url, metas: page.metas })
      if (!item?.title && page.arxiv && page.title) item = { kind: 'paper', title: page.title, url: `https://arxiv.org/abs/${page.arxiv}`, ids: { arxiv: page.arxiv } }
      if (item?.title && (item.kind ?? 'paper') === 'paper') {
        const result = await followIdentity(await post(`/api/library/collections/${collection.id}/items`, { ...item, kind: 'paper' }))
        if (result.created) counts.pages += 1
        else counts.updated += 1
      } else counts.skipped += 1
      await bridge.library.zoteroDone(attachment.key, '', '')
      return
    }
    const meta = fetched.meta
    const item = await completeFromPdf(fetched.hash, { kind: 'paper', title: meta.title, authors: meta.authors, ...(meta.date ? { date: meta.date } : {}) }, !meta.authors.length)
    const result = await followIdentity(await post(`/api/library/collections/${collection.id}/items`, item))
    const attached = await bridge.library.attach(result.item.key, fetched.hash, `zotero:${attachment.key}`)
    if (!attached.ok) { counts.failed.push(`${attachment.key}: ${attached.error}`); return }
    await bridge.library.zoteroDone(attachment.key, fetched.hash, fetched.name)
    if (result.created) counts.created += 1
    else counts.updated += 1
  }

  async function run() {
    const queue = folder.attachments.filter(entry => !entry.done)
    const counts = { done: 0, total: queue.length, created: 0, pages: 0, updated: 0, skipped: 0, failed: [] }
    stop.current = false
    setRunning(true)
    setProgress({ ...counts })
    setStatus('')
    let fatal = null
    const worker = async () => {
      while (queue.length && !stop.current && !fatal) {
        const attachment = queue.shift()
        try { await (mode === 'local' ? importLocal : importOne)(attachment, counts) } catch (problem) {
          // The server refusing an item (plan limit, signed out) stops the run; one bad file does not.
          if (problem.fatal || (problem.status && problem.status !== 400)) fatal = problem.message
          else counts.failed.push(`${attachment.key}: ${problem.message}`)
        }
        counts.done += 1
        setProgress({ ...counts, failed: [...counts.failed] })
      }
    }
    await Promise.all(Array.from({ length: mode === 'local' ? 4 : 2 }, worker))
    const finished = { ...counts, failed: [...counts.failed], stopped: stop.current, fatal }
    setProgress(finished)
    setRunning(false)
    await onChange()
    const settings = await bridge.library.settings()
    if (settings.webdav && counts.created > 0) {
      setStatus(t('libSyncing'))
      const synced = await bridge.library.sync()
      setStatus(synced.ok ? t('libSynced').replace('{up}', synced.pushed).replace('{down}', synced.pulled) : synced.error)
    }
    setFolder(await (mode === 'local' ? bridge.library.zoteroLocalOpen({ dir: folder.url }) : bridge.library.zoteroOpen({ url: folder.url, username: form.username, password: form.password || undefined })).catch(() => folder) ?? folder)
  }

  const pending = folder?.attachments.filter(entry => !entry.done).length ?? 0
  const megabytes = folder ? Math.round(folder.attachments.filter(entry => !entry.done).reduce((sum, entry) => sum + entry.size, 0) / 1e6) : 0
  const close = () => { setMode(null); setFolder(null); setForm(null); setProgress(null); setStatus('') }
  return (
    <div className="library-clipper library-store">
      <div className="row gap-s small">
        <span className="strong grow"><BookOpenText size={13} /> Zotero</span>
        {!mode && <button className="ghost tiny" disabled={!canEdit} title={canEdit ? t('libZoteroLocalHint') : t('libZoteroViewer')} onClick={() => openLocal()}><HardDrive size={11} />{t('libZoteroLocal')}</button>}
        {!mode && <button className="ghost tiny" disabled={!canEdit} title={canEdit ? t('libZoteroHint') : t('libZoteroViewer')} onClick={async () => { const settings = await bridge.library.settings(); setMode('webdav'); setForm({ url: '', username: settings.webdav?.username ?? '', password: '' }) }}><CloudDownload size={11} />WebDAV</button>}
        {mode === 'local' && !running && <button className="ghost tiny" title={t('libZoteroOtherFolder')} onClick={() => { setFolder(null); setProgress(null); openLocal({ pick: true }) }}><FileUp size={11} /></button>}
        {mode && !running && <button className="ghost tiny" title={t('libZoteroClose')} onClick={close}><X size={11} /></button>}
      </div>
      {mode === 'webdav' && form && !folder && (
        <form className="library-new" onSubmit={open}>
          <input className="small" placeholder="https://dav.jianguoyun.com/dav/zotero/" value={form.url} onChange={event => setForm({ ...form, url: event.target.value })} />
          <input className="small" placeholder={t('libWebdavUser')} value={form.username} onChange={event => setForm({ ...form, username: event.target.value })} />
          <input className="small" type="password" placeholder={t('password')} title={t('libZoteroPassword')} value={form.password} onChange={event => setForm({ ...form, password: event.target.value })} />
          <button className="primary tiny" disabled={!form.url}><Search size={11} />{t('libZoteroList')}</button>
        </form>
      )}
      {folder && !progress && (
        <div className="row gap-s small">
          <span className="grow muted" title={folder.url}>{folder.attachments.length - pending}/{folder.attachments.length}</span>
          {!running && pending > 0 && <button className="primary tiny" title={collection.personal ? t('libPersonal') : collection.name} onClick={run}><Download size={11} />{t('libZoteroImport').replace('{n}', pending).replace('{mb}', megabytes)}</button>}
          {running && <button className="ghost tiny" onClick={() => { stop.current = true }}><X size={11} />{t('libZoteroStop')}</button>}
          {!running && pending === 0 && <Check size={13} />}
        </div>
      )}
      {progress && (
        <div className="row gap-s small muted wrap">
          <span title={folder?.url}>{progress.done}/{progress.total}</span>
          <span title={t('libZoteroNew')}><FileText size={11} /> {progress.created}</span>
          {mode === 'webdav' && <span title={t('libZoteroPages')}><Globe size={11} /> {progress.pages}</span>}
          <span title={t('libZoteroExisting')}><Copy size={11} /> {progress.updated}</span>
          <span title={mode === 'local' ? t('libZoteroNoPdf') : t('libZoteroSkipped')}>– {progress.skipped}</span>
          <span className="grow" />
          {progress.failed.length > 0 && <span className="error-text" title={progress.failed.slice(0, 30).join('\n')}>✕ {progress.failed.length}</span>}
          {running && <button className="ghost tiny" title={t('libZoteroStop')} onClick={() => { stop.current = true }}><X size={11} /></button>}
          {!running && pending > 0 && <button className="primary tiny" onClick={run}><Download size={11} />{pending}</button>}
          {!running && pending === 0 && <Check size={13} />}
        </div>
      )}
      {progress?.fatal && <div className="error-box small">{progress.fatal}</div>}
      {status && <p className="small muted">{status}</p>}
    </div>
  )
}

function ClipperCard() {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [safari, setSafari] = useState(() => /Macintosh.*Version\/[^ ]+ Safari\//.test(navigator.userAgent))
  return <>
    <button className="lib-side-line ghost small" onClick={() => setOpen(true)} title={t('libClipperTip')}>
      <Puzzle size={14} />{t('libClipperShort')}<Download size={13} />
    </button>
    {open && <Modal label={t('libClipperShort')} onClose={() => setOpen(false)}>
      <div className="modal clip-guide">
        <div className="row gap"><Puzzle size={20} /><h3 className="grow">{t('libClipperShort')}</h3>
          <button className="ghost" aria-label={t('close')} onClick={() => setOpen(false)}><X size={16} /></button>
        </div>
        <p>{t('libClipperTip')}</p>
        <div className="segmented">
          <button className={!safari ? 'on' : ''} aria-pressed={!safari} onClick={() => setSafari(false)}>Chrome / Edge</button>
          <button className={safari ? 'on' : ''} aria-pressed={safari} onClick={() => setSafari(true)}>Safari · macOS</button>
        </div>
        <a className="button primary" download="miraleaf-clipper.zip" href="/miraleaf-clipper.zip"><Download size={15} />{t(safari ? 'libSafariDownload' : 'libClipperDownload')}</a>
        {safari ? <>
          <ol>
            <li>{t('libSafariDeveloper')}</li>
            <li>{t('libSafariTemporary')}</li>
            <li>{t('libSafariServer')} <code>{location.origin}</code></li>
          </ol>
          <p className="small muted">{t('libSafariLifetime')}</p>
          <details><summary>{t('libSafariApp')}</summary><p>{t('libSafariEnable')}</p></details>
        </> : <>
          <ol>
            <li>{t('libClipperInstall')} <code>chrome://extensions</code> / <code>edge://extensions</code></li>
            <li>{t('libClipperLoad')}</li>
            <li>{t('libClipperServer')} <code>{location.origin}</code></li>
          </ol>
          <p className="small muted">{t('libClipperUse')}</p>
        </>}
      </div>
    </Modal>}
  </>
}

/**
 * /library/connect?return=<extension page>: the browser clipper asks for a
 * library-only token. The token is handed to the extension's own page (in the
 * URL fragment, which is never sent anywhere), and only to an extension page.
 */
export function ConnectClipper({ me, config }) {
  const { t } = useI18n()
  const target = new URLSearchParams(location.search).get('return') ?? ''
  const valid = /^(chrome-extension|safari-web-extension|moz-extension):\/\/[\w-]+\/connected\.html$/i.test(target)
  // The clipper's own check that this answers the connection it started: handed back unchanged.
  const state = (new URLSearchParams(location.search).get('state') ?? '').slice(0, 200)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  async function allow() {
    try {
      const { token } = await post('/api/tokens', { name: t('libClipper'), scope: 'library' })
      setDone(true)
      location.href = `${target}#${new URLSearchParams({ server: location.origin, token, user: me.user.name, state })}`
    } catch (problem) { setError(problem.message) }
  }

  return (
    <div className="page">
      <Header me={me} config={config} />
      <main className="dashboard narrow">
        <section className="card connect-card">
          <h2 className="serif"><Puzzle size={20} /> {t('libConnectTitle')}</h2>
          {valid ? (
            <>
              <p>{t('libConnectBody').replace('{name}', me.user.name)}</p>
              <p className="muted small">{t('libConnectScope')}</p>
              <p className="muted small"><code>{target.split('/').slice(0, 3).join('/')}</code></p>
              <div className="row gap">
                <button className="primary" disabled={done} onClick={allow}>{t('libConnectAllow')}</button>
                <button className="ghost" onClick={() => window.close()}>{t('cancel')}</button>
              </div>
            </>
          ) : <p className="error-box">{t('libConnectInvalid')}</p>}
          {error && <div className="error-box">{error}</div>}
        </section>
      </main>
    </div>
  )
}
