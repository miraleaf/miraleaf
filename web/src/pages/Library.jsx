import { usage } from '../usage.js'
import { pdfFragment } from '../../../shared/pdf-citations.js'
import { AiReply } from '../components/AiReply.jsx'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronRight, Ellipsis, Folder, FolderOpen, Funnel, Pencil, SlidersHorizontal, BookOpen, BookOpenText, Check, CloudDownload, Copy, Download, ExternalLink, FileText, FileUp, Globe, HardDrive, Library as LibraryIcon, Link2, List, MessageSquareQuote, NotebookPen, PanelLeftClose, PanelLeftOpen, Plus, Puzzle, RefreshCw, Search, Shapes, Sparkles, TableProperties, Waypoints, Trash2, Users, X } from 'lucide-react'
import { del, get, kTokens, patch, post, relativeTime, watchAccount } from '../api.js'
import { useI18n } from '../i18n.js'
import { useVisitorLogin } from '../components/VisitorSession.jsx'
import { ConfirmAction } from '../components/ConfirmAction.jsx'
import { Modal, NameDialog } from '../components/Modal.jsx'
import { Header } from './Dashboard.jsx'
import { DesktopWindowButton } from '../components/DesktopWindowButton.jsx'
import { SITE_NAMES, CONCEPT_TYPES, ITEM_KINDS, LINK_KINDS, PAPER_TYPES, fromText } from '../../../shared/capture.js'
import { bridge, followIdentity } from '../desktop.js'
import { navigate } from '../main.jsx'
import { slot } from '../plugins.js'

import { RESEARCH_TYPES, extractionAspects, suggestResearchType } from '../../../shared/extraction.js'
import { PaperMap } from '../components/PaperMap.jsx'
import { readPdf, saveReferences } from '../pdftext.js'
import { BibExport, GraphExport } from '../components/library/LibraryExport.jsx'
import { SavedMinutes } from '../components/library/MinutesReader.jsx'
import { CaptureDraft } from '../components/library/CaptureDraft.jsx'
import { ClippedContent } from '../components/library/ClippedContent.jsx'
import { LibraryTable } from '../components/library/LibraryTable.jsx'
import { SideFilters } from '../components/library/SideFilters.jsx'
import { ZoteroDetails } from '../components/library/ZoteroDetails.jsx'
import { CiteCard } from '../components/library/CiteCard.jsx'
import { BulkBar } from '../components/library/BulkBar.jsx'
import { LibraryAgent } from '../components/library/LibraryAgent.jsx'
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

function LibraryActions({ label, icon: Icon = Ellipsis, buttonClass = 'library-more', panelClass = '', trigger, active, focusInput, children }) {
  const id = useId()
  const panel = useRef(null)
  const close = () => panel.current?.hidePopover()
  return <>
    <button type="button" ref={trigger} className={`ghost small library-tool ${buttonClass}${active ? ' on' : ''}`}
      popoverTarget={id} aria-label={label} title={label} onClick={event => {
      const box = event.currentTarget.getBoundingClientRect()
      panel.current.style.setProperty('--library-anchor-right', `${window.innerWidth - box.right}px`)
      panel.current.style.top = `${box.bottom + 5}px`
    }}><Icon size={17} /></button>
    <div id={id} className={`library-action-panel ${panelClass}`} ref={panel} popover="auto" role="group" aria-label={label}
      onToggle={event => { if (focusInput && event.newState === 'open') panel.current?.querySelector('input')?.focus() }}>
      {children(close)}
    </div>
  </>
}

function LibraryMessage({ error, children, onClose }) {
  const { t } = useI18n()
  return <div className={`${error ? 'error-box' : 'notice-box'} library-notice`} role={error ? 'alert' : 'status'}>
    <span className="grow">{children}</span>
    <button className="ghost tiny" aria-label={t('uxClose')} onClick={onClose}><X size={14} /></button>
  </div>
}

// JSON-LD 中已有的 @id 只包含条目 ID。登录后用普通条目接口校验访问权限并定位文献集。
export function Library(props) {
  const { t } = useI18n()
  const nodeId = location.pathname.match(/^\/library\/item\/([^/]+)/)?.[1]
  const [target, setTarget] = useState(null)
  useEffect(() => {
    if (!nodeId) return
    let cancelled = false
    get(`/api/library/items/${encodeURIComponent(nodeId)}`).then(entry => {
      if (!cancelled) setTarget({ collection: entry.collectionId, id: entry.id, fromLink: true })
    }).catch(problem => { if (!cancelled) setTarget({ error: problem.message }) })
    return () => { cancelled = true }
  }, [nodeId])
  if (nodeId && !target?.id) return <div className="page library-page">
    <Header me={props.me} config={props.config} />
    <main className="dashboard narrow">
      {target?.error ? <p className="error-box" role="alert">{target.error}</p> : <p role="status">{t('uxLoading')}</p>}
      <a className="button" href="/library">{t('uxBackList')}</a>
    </main>
  </div>
  return <LibraryPage {...props} target={nodeId ? target : null} />
}

function LibraryPage({ me, config, drafts, setDrafts, libraryView, target }) {
  const visitorLogin = useVisitorLogin()
  const { t } = useI18n()
  const [collections, setCollections] = useState(null)
  const [invitations, setInvitations] = useState([])
  // Hold search terms in memory only for the trip to a paper and back.
  const [saved] = useState(() => {
    if (target?.id) return target
    const params = new URLSearchParams(location.search)
    const collection = params.get('c')
    if (collection && params.get('item')) return { collection, id: params.get('item'), fromLink: true }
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
    // 切换文献详情的容器会卸载校对页，等用户关闭纪要后再切换。
    const change = () => {
      const reader = document.querySelector('.minutes-reader')?.closest('dialog')
      if (reader?.open) reader.addEventListener('close',change,{once:true})
      else setCompact(screen.matches)
    }
    screen.addEventListener('change', change)
    // 首次渲染到注册监听之间也可能切换宽度，及时恢复窄屏文献问答的“调整选择”入口。
    change()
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
  const [detailMessage, setDetailMessage] = useState(null)
  const [collectionDialog, setCollectionDialog] = useState(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [sidebarHidden, setSidebarHidden] = useState(saved.sidebarHidden ?? false)
  const [newCollection, setNewCollection] = useState(null)
  const [showMembers, setShowMembers] = useState(false)
  const [view, setView] = useState(saved.view === 'map' ? 'map' : 'list')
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
  const [checked, setChecked] = useState(() => saved.checked ?? new Set())
  const [asking, setAsking] = useState(false)
  const addTrigger = useRef(null)
  const listBody = useRef(null)
  const filtered = Boolean(query || smart || tag || kind || folder)
  const concepts = kind === 'concept'
  function chooseKind(next) {
    if (concepts !== (next === 'concept')) {
      setSelected(null)
      setChecked(new Set())
      setSmart('')
      setTag('')
      setFolder('')
    }
    if (next === 'concept') setView('list')
    setKind(next)
  }
  function resetFilters() {
    setFolder('')
    setQuery('')
    setSmart('')
    setTag('')
    chooseKind('')
  }
  const searchInput = useRef(null)

  const collectionRequest = useRef(0)
  const loadCollections = useCallback(async () => {
    const ticket = ++collectionRequest.current
    const data = await get('/api/library')
    if (ticket !== collectionRequest.current) return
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
    return list
  }, [current])
  useEffect(() => {
    currentCollection.current = current
    setAsking(!!(restore.current && current === saved.collection && saved.chat))
    setItems([])
    setLinks([])
    setSelected(null)
    setShowMembers(false)
    setNotice('')
    setError('')
    if (current !== saved.collection) restore.current = null
    if (!restore.current) { setChecked(new Set()); resetFilters() }
    setFiltersOpen(false)
    if (current) history.replaceState(null, '', `/library?c=${current}`)
    if (current) {
      const started = performance.now()
      loadItems().then(list => {
        if (list) usage('library.load',list.length ? 'ok' : 'empty',performance.now()-started)
      }).catch(problem => {
        usage('library.load','error',performance.now()-started)
        setError(problem.message)
      })
    }
  }, [current, loadItems])

  useEffect(() => watchAccount(['library'], () => {
    Promise.all([loadCollections(), loadItems()]).catch(problem => {
      if (problem.status !== 404 && problem.status !== 403) setError(problem.message)
    })
  }), [loadCollections, loadItems])

  const searching = !!query.trim()
  const index = useMemo(() => searching ? items.map(searchText) : null, [items, searching])
  const visible = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    const compare = SORTS[sort] ?? SORTS.added
    return items.filter((item, i) => (!folder || item.folder === folder || (item.folderImport?.folders ?? item.zotero?.folders)?.includes(folder)) && (kind ? item.kind === kind : item.kind !== 'concept') && (!smart || SMART[smart](item)) && (!tag || item.tags?.includes(tag)) && terms.every(term => index[i].includes(term)))
      .sort(reversed ? (a, b) => compare(b, a) : compare)
  }, [items, query, kind, smart, tag, folder, sort, reversed, index])
  function read(id, citation, chat) {
    const table = listBody.current?.querySelector('.lib-table')
    const row = table?.querySelector(`.lib-row[data-id="${id}"]`)
    const offset = row && row.getBoundingClientRect().top - table.getBoundingClientRect().top
    libraryView.current = { user: me.user.id, collection: current, id, query, kind, smart, tag, folder, reversed, view, sidebarHidden, checked, offset, citation, chat }
    navigate(`/library/read/${id}` + (citation ? pdfFragment(citation) : ''), { fromLibrary: true })
  }
  useEffect(() => {
    if (!restore.current || !items.length || !collection) return
    if (saved.fromLink) {
      restore.current = null
      const entry = items.find(item => item.id === saved.id)
      if (!entry) return
      if (entry.kind === 'concept') chooseKind('concept')
      setSelected(saved.id)
    } else {
      if (drafts[saved.id] && selected !== saved.id) {
        setSelected(saved.id)
        return
      }
      restore.current = null
    }
    const table = listBody.current?.querySelector('.lib-table')
    const row = table?.querySelector(`.lib-row[data-id="${saved.id}"]`)
    const trigger = row?.querySelector('.open-reader')
    trigger?.focus({ preventScroll: true })
    if (row && saved.offset != null) {
      const top = table.scrollTop + row.getBoundingClientRect().top - table.getBoundingClientRect().top - saved.offset
      table.scrollTo({ top, behavior: 'instant' })
    }
    row?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [items, collection, saved, drafts, selected])
  const active = visible.find(item => item.id === selected)
  const hits = visible.length > 0
  useEffect(() => {
    if (!query.trim()) return
    const timer = setTimeout(() => usage('library.search',hits ? 'ok' : 'empty'),650)
    return () => clearTimeout(timer)
  }, [query,hits])
  useEffect(() => { if (active) usage('library.detail','view') }, [active?.id])
  function closeDetail() {
    setSelected(null)
    setDetailMessage(null)
  }
  // 筛选后，批量操作只作用于仍在列表内的勾选项。
  const picked = useMemo(() => visible.filter(item => checked.has(item.id)), [visible, checked])
  const papers = picked.filter(item => item.kind === 'paper')
  const askingPapers = asking && view === 'list' && !concepts && !active
  const askButton = collection && view === 'list' && !concepts && (
    <button className="lib-ask-button small" aria-label={t('askAgent')} title={t('askAgent')} aria-pressed={askingPapers} onClick={() => {
      if (visitorLogin) return visitorLogin()
      setSelected(null)
      setAsking(!askingPapers)
    }}><MessageSquareQuote size={14}/><span>{t('askAgent')}</span></button>
  )
  const refreshLibrary = () => Promise.all([loadItems(), loadCollections()])
  useEffect(() => { try { localStorage.setItem('miraleaf.lib.sort', sort) } catch { /* private mode */ } }, [sort])
  // "/" and the project search shortcut both focus the library search.
  useEffect(() => {
    const onKey = event => {
      if (document.querySelector('dialog[open], .library-action-panel:popover-open') || event.defaultPrevented || event.isComposing) return
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') || document.activeElement?.isContentEditable
      if (event.key === 'Escape' && !typing) { setSelected(null); setAsking(false); setFiltersOpen(false); return }
      if (event.metaKey || event.ctrlKey ? event.key.toLowerCase() !== 'k' : event.key !== '/' || typing) return
      event.preventDefault()
      searchInput.current?.select()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  async function add(event, close) {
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
      close()
      if (query || smart || tag || folder || (kind && kind !== result.item.kind)) resetFilters()
      setSelected(result.item.id)
      if (!result.created) setNotice(t('libAlready'))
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
    <div className="page library-page library-workspace">
      <Header me={me} config={config} draft={adding} busy={busy} />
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
      <main className={`library${sidebarHidden ? ' sidebar-hidden' : ''}${askingPapers ? ' asking-papers' : ''}`}>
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
          {collection && <SideFilters key={collection.id} items={items} concepts={concepts} onSources={() => chooseKind('')} smart={smart} tag={tag} folder={folder}
            onFolder={value => { setFolder(value); setFiltersOpen(false) }}
            onSmart={value => { setSmart(value); setFiltersOpen(false) }} onTag={value => { setTag(value); setFiltersOpen(false) }}
            folderTree={collection.importedFolders ?? collection.zoteroFolders} sortFolderNames={Boolean(collection.zoteroFolders)} />}
          <span className="grow" />
          {bridge?.library && <DesktopStore onChange={loadItems} />}
          <ClipperCard />
        </aside>

        <section className="library-main">
          <div className="library-head">
            <div className="library-heading">
              <button className={`ghost small library-tool${compact ? ' library-side-toggle' : ''}`} aria-controls="collection-filters"
                aria-expanded={compact ? filtersOpen : !sidebarHidden}
                aria-label={t('uxFilters')} title={t('uxFilters')} onClick={() => compact ? setFiltersOpen(value => !value) : setSidebarHidden(value => !value)}>
                {compact ? <SlidersHorizontal size={16} /> : sidebarHidden ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
              </button>
              {collection && <h1 className="serif ellipsis" title={collection.personal ? t('libPersonal') : collection.name}>{collection.personal ? t('libPersonal') : collection.name}</h1>}
            </div>
            <div className="library-search">
              <Search size={16} className="muted" />
              <input ref={searchInput} type="search" aria-label={t('libSearch')} aria-keyshortcuts="/ Meta+k Control+k" value={query}
                onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); setQuery('') } }}
                onChange={event => setQuery(event.target.value)} placeholder={t('libSearch')} />
              {query ? <button className="ghost tiny" aria-label={t('uxClear')} onClick={() => { setQuery(''); searchInput.current.focus() }}><X size={14} /></button> : <kbd>/</kbd>}
            </div>
            {canEdit && <LibraryActions key={`add:${current}`} label={t('libAdd')} icon={Plus} buttonClass="library-add-trigger" panelClass="library-add-panel"
              trigger={addTrigger} focusInput>{close => (
                <form className="library-add" onSubmit={event => add(event, close)}>
                  <input aria-label={t('libAddHint')} value={adding} onChange={event => setAdding(event.target.value)} placeholder={t('libAddHint')} title={t('libAddPlaceholder')} />
                  <button className="primary" disabled={busy || !adding.trim()}><Plus size={15} />{busy ? t('uxSaving') : t('libAdd')}</button>
                </form>
              )}</LibraryActions>}
            <LibraryActions label={t('libTypeFilter')} icon={Funnel} buttonClass="library-type-trigger" active={Boolean(kind)}>{close => (
              <div className="library-kinds">
                {['', ...ITEM_KINDS].map(value => (
                  <button key={value || 'all'} aria-pressed={kind === value} className="ghost small" data-kind={value} onClick={() => { chooseKind(value); close() }}>
                    {t(value ? `libKind_${value}` : 'libAll')}{kind === value && <Check size={14} />}
                  </button>
                ))}
              </div>
            )}</LibraryActions>
            <div className="library-view-actions">
              <div className="segmented">
                {[['list', 'list', List], ['map', 'libPaperMap', Waypoints]].map(([id, key, Icon]) =>
                  <button key={id} className={view === id ? 'on' : ''} title={t(key)} aria-label={t(key)} aria-pressed={view === id} onClick={() => { if (id === 'map' && concepts) chooseKind(''); setView(id) }}>
                    <Icon size={15} /><span>{t(key)}</span>
                  </button>)}
              </div>
              {!papers.length && askButton}
            </div>
            {collection && <LibraryActions key={current} label={t('libCollectionActions')}>{close => <>
              {!collection.personal && <button className="ghost small" aria-expanded={showMembers} title={t('libShareHint')} onClick={event => { close(); if (visitorLogin) visitorLogin(event); else setShowMembers(value => !value) }}><Users size={14} />{t('share')}</button>}
              {canEdit && <button className="ghost small" disabled={busy} onClick={() => { close(); setCollectionDialog('batch') }}><Folder size={14}/>{t('libBatch')}</button>}
              {!concepts && <BibExport collection={collection} items={visible} onNotice={text => { close(); setNotice(text) }} onError={setError} />}
              <GraphExport collection={collection} empty={!items.length} onNotice={text => { if (text) close(); setNotice(text) }} onError={setError} />
              {!collection.personal && collection.role === 'owner' && <>
                <button className="ghost small" onClick={() => { close(); setCollectionDialog('rename') }}><Pencil size={14} />{t('rename')}</button>
                <button className="ghost small danger" onClick={() => { close(); setCollectionDialog('delete') }}><Trash2 size={14} />{t('delete')}</button>
              </>}
            </>}</LibraryActions>}
          </div>
          {showMembers && collection && <Members collection={collection} me={me} onChange={loadCollections} onClose={() => setShowMembers(false)} onLeft={() => { setCurrent(null); loadCollections() }} />}
          {error && <LibraryMessage error onClose={() => setError('')}>{error}</LibraryMessage>}
          {notice && <LibraryMessage onClose={() => setNotice('')}>{notice}</LibraryMessage>}
          {(folder || smart || tag) && <div className="library-active-filters">
            {folder && <button className="chip accent lib-active-filter" onClick={() => setFolder('')}>{(collection?.importedFolders ?? collection?.zoteroFolders)?.find(entry => entry.key === folder)?.name ?? folder} <X size={11}/></button>}
            {(smart || tag) && <button className="chip accent lib-active-filter" onClick={() => { setSmart(''); setTag('') }}>{tag || t(`libFilter${smart[0].toUpperCase()}${smart.slice(1)}`)} <X size={11} /></button>}
            <button className="ghost small" onClick={resetFilters}>{t('uxReset')}</button>
          </div>}
          {collection && picked.length > 0 && view === 'list' && (
            <BulkBar items={picked} collections={collections} collection={collection} canEdit={canEdit} askButton={papers.length > 0 ? askButton : null} onClear={() => setChecked(new Set())}
              onChanged={refreshLibrary} onNotice={setNotice} onError={setError} />
          )}
          <div className="library-body" ref={listBody} data-view={view}>
            {view === 'map' ? <PaperMap key={current} collection={collection} items={items} links={links} filteredItems={filtered ? visible : null} local={local} selected={selected} onSelect={setSelected} canEdit={canEdit} onChanged={refreshLibrary} onError={setError} onNotice={setNotice} />
            : (
            <LibraryTable key={current} concepts={concepts} compact={compact} onRead={read}
              onReset={filtered ? resetFilters : canEdit ? () => addTrigger.current?.click() : null} filtered={filtered}
              drafts={drafts} items={visible} selected={selected} onSelect={setSelected} checked={checked} onChecked={setChecked} sort={sort} reversed={reversed} onSort={sortBy} local={local}
              empty={collections ? (concepts && !query ? t('libEmptyConcepts') : !filtered ? t('libEmpty') : t('refsNoMatch')) : ''} />
            )}
            {!compact && view === 'list' && active?.abstract && (
              <div className="library-abstract">
                <article key={active.id} className="card">
                  <h2><BookOpenText size={15} />{t('libAbstract')}</h2>
                  <p className="library-text">{active.abstract}</p>
                </article>
              </div>
            )}
          </div>
        </section>
        {!visitorLogin && collection && <LibraryAgent key={collection.id} collectionId={collection.id} compact={compact} open={askingPapers}
          selected={papers} onClose={() => setAsking(false)} resume={current === saved.collection ? saved.chat : null}
          onRead={(id, ref, chat) => {
            if (!items.some(item => item.id === id)) return false
            read(id, ref, chat)
            return true
          }}
          onRemove={id => setChecked(old => { const next = new Set(old); next.delete(id); return next })}
          onRestore={snapshot => {
            resetFilters()
            const ids = new Set(snapshot.map(item => item.id))
            const available = items.filter(item => item.kind === 'paper' && ids.has(item.id))
            setChecked(new Set(available.map(item => item.id)))
            return available.length === ids.size
          }} />}
        {active && (
          <DetailPane compact={compact} title={active.title} onClose={closeDetail}>
            <ItemDetail onRead={read} backLabel={t(view === 'map' ? 'uxClose' : 'uxBackList')} onClose={closeDetail} draft={drafts[active.id]}
              updateDraft={(fields, expected) => updateDraft(active.id, fields, expected)} key={active.id} item={active} items={items} links={links} collections={collections} collection={collection} extraction={features?.extractions ? { ...features.extractions, aiRemaining: features.aiRemaining } : null} onUsage={loadCollections} canEdit={canEdit} localPdf={local[active.key]}
              onLocal={async () => bridge?.library && setLocal(await bridge.library.status(items.filter(entry => entry.kind !== 'concept').map(entry => entry.key)))}
              onChanged={refreshLibrary}
              onDeleted={async () => { updateDraft(active.id, null); closeDetail(); await Promise.all([loadItems(), loadCollections()]) }}
              message={detailMessage?.id === active.id ? detailMessage : null} onDismiss={() => setDetailMessage(null)}
              onError={text => setDetailMessage({ id: active.id, text, error: true })} onNotice={text => setDetailMessage({ id: active.id, text })} />
          </DetailPane>
        )}
      </main>
    </div>
  )
}

function ItemDetail({ onRead, backLabel, onClose, draft, updateDraft, item, items, links, collections, collection, extraction, onUsage, canEdit, localPdf, onLocal, onChanged, onDeleted, message, onDismiss, onError, onNotice }) {
  const { t } = useI18n()
  const initial = {
    kind: item.kind, title: item.title, authors: (item.authors ?? []).join('; '), date: item.date ?? '', venue: item.venue ?? '',
    conceptType: item.conceptType ?? 'topic',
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
    const fields = { baseUpdated: item.updated, ...draft, [field]: value }
    if (value === initial[field]) delete fields[field]
    updateDraft(Object.keys(fields).length > 1 ? fields : null)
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
        baseUpdated: form.baseUpdated ?? item.updated,
        ...(form.kind === 'concept' ? { conceptType: form.conceptType } : {}),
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
      await onChanged()
    } catch (problem) { onError(problem.message) }
  }

  async function addLink(event) {
    event.preventDefault()
    if (!linkForm.to) return
    try { await post(`/api/library/collections/${item.collectionId}/links`, { kind: linkForm.kind, from: item.id, to: linkForm.to }); setLinkForm({ ...linkForm, to: '' }); await onChanged() } catch (problem) { onError(problem.message) }
  }

  async function removeLink(edge) {
    try { await del(`/api/library/collections/${item.collectionId}/links`, { kind: edge.kind, from: edge.from, to: edge.to }); await onChanged() } catch (problem) { onError(problem.message) }
  }

  const readOnly = !canEdit || saving
  const originalFolders = new Map((collection?.importedFolders ?? collection?.zoteroFolders ?? []).map(entry => [entry.key, entry]))
  const memberships = (item.folderImport?.folders ?? item.zotero?.folders ?? []).flatMap(key => {
    if (!originalFolders.has(key)) return []
    const names = []
    for (let entry = originalFolders.get(key); entry; entry = originalFolders.get(entry.parent)) names.unshift(entry.name)
    return [{ key, path: names.join(' › ') }]
  })
  // A paper saved before types existed shows its volume, issue and pages if it has any.
  const typeFields = form.kind !== 'paper' ? null : TYPE_FIELDS[form.type] ?? (item.volume || item.issue || item.pages ? TYPE_FIELDS.article : null)
  return (
    <aside className="library-detail card" onKeyDown={event => {
      if (canEdit && dirty && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save() }
    }}>
      {deleting && <ConfirmAction title={t('libDeleteItem')} detail={item.title} action={t('delete')} onClose={() => setDeleting(false)}
        onConfirm={async () => { await del(`/api/library/items/${item.id}`); await onDeleted() }} />}
      <div className="row gap-s library-detail-actions">
        <button className="ghost library-back" onClick={onClose}><X size={15} />{backLabel}</button>
        <span className="grow" />
        {form.kind !== 'concept' && !dirty && <DesktopWindowButton href={`/library/read/${item.id}`} label="desktopReadWindow" />}
        {form.kind !== 'concept' && <button className="small primary" disabled={saving || (dirty && !form.title.trim())} onClick={async () => { if (!dirty || await save()) onRead(item.id) }}><BookOpenText size={14} />{dirty ? t('uxSaveRead') : t('libRead')}</button>}
        {(item.url || localPdf || canEdit) && <LibraryActions label={t('libItemActions')}>{close => <>
          {item.url && <a className="button small ghost" href={item.url} target="_blank" rel="noreferrer noopener" onClick={close}><ExternalLink size={14} />{t('libOpenSource')}</a>}
          {bridge?.library && localPdf && <button className="ghost small" onClick={() => { close(); bridge.library.reveal(item.key) }}><FolderOpen size={14} />{t('libReveal')}</button>}
          {canEdit && <button className="ghost small danger" disabled={saving} onClick={() => { close(); setDeleting(true) }}><Trash2 size={14} />{t('delete')}</button>}
        </>}</LibraryActions>}
        {message && <LibraryMessage error={message.error} onClose={onDismiss}>{message.text}</LibraryMessage>}
      </div>
      <div className="library-detail-summary">
        <textarea aria-label={t('libColTitle')} className="library-title-input serif" rows={2} value={form.title} readOnly={readOnly} onChange={event => set('title', event.target.value)} />
        <div className="row gap-s library-detail-head">
          <select className="small" value={form.kind} disabled={readOnly} onChange={event => set('kind', event.target.value)}>
            {ITEM_KINDS.map(value => <option key={value} value={value}>{t(`libOne_${value}`)}</option>)}
          </select>
          {form.kind === 'paper' && (
            <select className="small library-type" value={form.type} disabled={readOnly} title={t('libType')} onChange={event => set('type', event.target.value)}>
              <option value="">{t('libType')}</option>
              {PAPER_TYPES.map(value => <option key={value} value={value}>{t(`libType_${value}`)}</option>)}
            </select>
          )}
          {form.kind === 'paper' && item.researchType && <span className="chip accent">{t(`libResearch_${item.researchType}`)}</span>}
          {item.site && <span className="chip">{siteLabel[item.site] ?? item.site}</span>}
        </div>
        {form.kind === 'concept' && (
          <select className="small" value={form.conceptType} disabled={readOnly} onChange={event => set('conceptType', event.target.value)}>
            {CONCEPT_TYPES.map(value => <option key={value} value={value}>{t(`libConcept_${value}`)}</option>)}
          </select>
        )}
        {bridge?.library && item.kind !== 'concept' && <LocalPdf item={item} local={localPdf} onChange={onLocal} onError={onError} />}
      </div>
      {form.kind === 'note' && form.note && <SavedMinutes key={item.id} title={form.title} source={form.note} apply={readOnly ? null : value => set('note',value)}/>}
      {form.kind !== 'concept' && <section className="library-detail-fields" aria-label={t('libTabInfo')}>
        <label>{t('libAuthors')}<input value={form.authors} readOnly={readOnly} onChange={event => set('authors', event.target.value)} /></label>
        <div className="library-detail-reference-row">
          {/* A book, a thesis and a report come from a publisher, a school, an institution; everything else appeared somewhere. */}
          {form.kind === 'paper' && PUBLISHED_BY[form.type]
            ? <label className="grow">{t(PUBLISHED_BY[form.type])}<input value={form.publisher} readOnly={readOnly} onChange={event => set('publisher', event.target.value)} /></label>
            : <label className="grow">{t(form.kind === 'paper' && form.type === 'chapter' ? 'libBook' : 'libVenue')}<input value={form.venue} readOnly={readOnly} onChange={event => set('venue', event.target.value)} /></label>}
          <label>{t('libDate')}<input value={form.date} readOnly={readOnly} onChange={event => set('date', event.target.value)} /></label>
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
      </section>}
      {memberships.length > 0 && <section className="library-detail-section">
        <h2>{t('libFolders')}</h2>
        <ul className="library-detail-memberships">
          {memberships.map(({ key, path }) => <li key={key}><Folder size={13} /><span>{path}</span></li>)}
        </ul>
      </section>}
      {item.zotero && <ZoteroDetails item={item} />}
      {item.kind !== 'concept' && <details className="library-cite-disclosure">
        <summary><ChevronRight size={14} /><strong>{t('libTabCite')}</strong>{item.citeKey && <code className="ellipsis">{item.citeKey}</code>}</summary>
        <CiteCard item={item} canEdit={canEdit} onChanged={onChanged} onNotice={onNotice} onError={onError} />
      </details>}
      <ClippedContent item={item} />
      <label>{t('libTags')}<input value={form.tags} readOnly={readOnly} placeholder="nlp, agents" onChange={event => set('tags', event.target.value)} /></label>
      <label>{t('libFolder')}<input list="library-folders" value={form.folder} maxLength={80} readOnly={readOnly} onChange={event => set('folder', event.target.value)} /></label>
      <datalist id="library-folders">{[...new Set(items.map(i => i.folder).filter(Boolean))].map(name => <option key={name} value={name}/>)}</datalist>
      <label>{t('libNote')}<textarea rows={4} value={form.note} readOnly={readOnly} onChange={event => set('note', event.target.value)} /></label>
      {form.kind === 'note' && form.note.trim() && <CaptureDraft key={item.id} title={form.title} source={form.note} apply={readOnly ? null : value => set('note',value)}/>}
      {canEdit && item.kind !== 'concept' && <Suggestions key={`s-${item.id}`} item={item} collection={collection} extraction={extraction} onApplied={onChanged} onUsed={onUsage} onError={onError} />}
      {item.kind !== 'concept' && <Facets item={item} collection={collection} />}
      {canEdit && (
        <div className="library-save">
          {saveError && <div role="alert" className="error-box small">{saveError}</div>}
          <div className="row gap-s wrap">
            <button className="primary small" disabled={!dirty || saving || !form.title.trim()} onClick={save}>{saving ? t('uxSaving') : t('libSave')}</button>
            <span className="small muted" role="status">{dirty ? t('uxUnsaved') : saved ? t('uxSaved') : ''}</span>
            {dirty && <button className="tiny ghost" disabled={saving} onClick={() => { updateDraft(null); setSaveError('') }}>{t('uxDiscard')}</button>}
          </div>
        </div>
      )}

      <div className="library-section">
        <div className="small strong"><Link2 size={13} /> {t('libRelations')}</div>
        {related.length === 0 && <div className="muted small">{t('libNoRelations')}</div>}
        {related.map(edge => (
          <div key={`${edge.kind}${edge.from}${edge.to}`} className="row gap-s small library-relation">
            {edge.from === item.id
              ? <><span className="chip accent">{t(`libLink_${edge.kind}`)}</span><span className="grow ellipsis">{titleOf(edge.to)}</span></>
              : <><span className="grow ellipsis">{titleOf(edge.from)}</span><span className="chip accent">{t(`libLink_${edge.kind}`)}</span><span className="muted">{t('libThis')}</span></>}
            {canEdit && <button className="ghost tiny" aria-label={`${t('unlink')} · ${titleOf(edge.from === item.id ? edge.to : edge.from)}`} onClick={() => removeLink(edge)}><X size={12} /></button>}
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

function Members({ collection, me, onChange, onLeft, onClose }) {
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
      <div className="row gap-s">
        <p className="grow muted small">{t('libShareWhat')}</p>
        <button className="ghost small" aria-label={t('uxClose')} onClick={onClose}><X size={15} /></button>
      </div>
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
    } catch (problem) { onError(problem.message) } finally { setBusy(false) }
  }
  if (local) return (
    <div className="row gap-s small library-local">
      <HardDrive size={13} /><span className="grow">{t('libPdfHere')} · {(local.size / 1048576).toFixed(1)} MB</span>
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
 * AI reading of one source against the confirmed research questions, plus
 * concepts and links. Reads the full text when a PDF is at
 * hand — the desktop app's local copy, the reader's open document, or a file
 * picked here (read in this browser, not uploaded) — otherwise the abstract.
 * Each answer shows its evidence; quotes not found in the text are flagged.
 */
export function Suggestions({ item, collection = item, extraction = null, onApplied, onUsed = null, onError, getText = null }) {
  const visitorLogin = useVisitorLogin()
  const extractionLimit = slot('extractionLimit')
  const { t, lang } = useI18n()
  const [state, setState] = useState(null)
  const [chosen, setChosen] = useState(new Set())
  const fileInput = useRef(null)

  async function run(read, researchType) {
    setState('loading')
    try {
      if (read?.text) saveReferences(item.id, read.references)
      const result = await post(`/api/library/items/${item.id}/extract`, { context: read?.text, researchType, language: lang })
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

  async function start(file) {
    setState('reading')
    let read = null
    try {
      if (file) read = await readPdf(file)
      else if (getText) read = await getText()
      else if (bridge?.library) {
        const local = await bridge.library.open(item.key)
        if (local) read = await readPdf(local.url)
      }
    } catch (problem) { onError(problem.message) }
    if (item.kind === 'paper') {
      // 读取本地文件只用于预选类型。用户确认后才提交正文、调用模型。
      setState({ confirm: true, read, suggestion: suggestResearchType(item, read?.text), choice: state?.choice })
    } else if (read?.text) {
      await run(read)
    } else {
      setState('choose')
    }
  }

  async function apply() {
    try {
      await post(`/api/library/items/${item.id}/extract/apply`, {
        researchType: state.researchType,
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
  if (visitorLogin) return <div className="library-section library-extract">
    <button className="small" onClick={visitorLogin}><Sparkles size={13} />{t('libSuggest')}</button>
    <span className="small muted">{t('visitorProtected')}</span>
  </div>
  const limit = extractionLimit?.({ item, extraction, t }) ?? null
  if (!state && limit?.blocked) return limit.blocked
  if (!state) return (
    <div className="library-section library-extract">
      <button className="small" onClick={() => start()}><Sparkles size={13} />{t('libSuggest')}</button>
      {limit?.note}
      {extraction && <span className="small muted">{t('libExtractCost')}{Number.isFinite(extraction.aiRemaining) ? ` · ${t('libAiLeft').replace('{n}', kTokens(extraction.aiRemaining).replace(/k$/, ''))}` : ''}</span>}
    </div>
  )
  if (state === 'reading' || state === 'loading') return <div className="library-section muted small">{t(state === 'reading' ? 'uxLoading' : 'libReadingPaper')}</div>
  const picker = <input ref={fileInput} type="file" accept="application/pdf,.pdf" hidden onChange={event => {
    const file = event.target.files?.[0]
    if (file) start(file)
  }} />
  if (state.confirm) {
    const selected = state.choice ?? state.suggestion
    return (
      <Modal label={t('libConfirmType')} onClose={() => setState(null)}>
        <div className="modal research-type">
          <h3>{t('libConfirmType')}</h3>
          <div className="muted small research-title">{item.title}</div>
          <div className="research-options">
            {RESEARCH_TYPES.map(type => (
              <label key={type} className={type === selected ? 'selected' : ''}>
                <input type="radio" name="research-type" value={type} checked={type === selected} onChange={() => setState({ ...state, choice: type })} />
                <span>
                  <strong>{t(`libResearch_${type}`)}</strong>
                  {state.suggestion === type && <span className="chip accent">{t(item.researchType ? 'libTypeSaved' : 'libTypeSuggested')}</span>}
                  <span className="muted small">{extractionAspects(type, collection).map(aspect => aspectLabel(aspect, lang)).join(lang === 'zh' ? '、' : ', ')}</span>
                </span>
              </label>
            ))}
          </div>
          <div className="row gap-s wrap small muted">
            <FileText size={15} />
            {state.read?.text ? t('libFullSource') : <>
              {t('libBriefSource')}
              <button className="small" onClick={() => fileInput.current?.click()}>{t('libPickPdf')}</button>
              {picker}
            </>}
          </div>
          <div className="row gap-s">
            <span className="grow" />
            <button className="ghost" onClick={() => setState(null)}>{t('cancel')}</button>
            <button className="primary" disabled={!selected} onClick={() => run(state.read, selected)}>{t('libConfirmExtract')}</button>
          </div>
        </div>
      </Modal>
    )
  }
  if (state === 'choose') return (
    <div className="library-section">
      <p className="small muted">{t('libNeedFullText')}</p>
      <div className="row gap-s wrap">
        <button className="small primary" onClick={() => fileInput.current?.click()}><FileUp size={13} />{t('libPickPdf')}</button>
        <button className="small" onClick={() => run(null)}>{t('libAbstractOnly')}</button>
        <button className="ghost small" onClick={() => setState(null)}>{t('cancel')}</button>
      </div>
      {picker}
    </div>
  )
  return (
    <div className="library-section library-suggest">
      <div className="small strong"><Sparkles size={13} /> {t('libSuggested')} {state.researchType && <span className="chip accent">{t(`libResearch_${state.researchType}`)}</span>}</div>
      <div className={`small ${state.source === 'fulltext' ? 'muted' : 'notice-box'}`}>{state.source === 'fulltext' ? t('libReadFull').replace('{n}', Math.round(state.characters / 1000)) : t('libReadAbstract')}</div>
      {Number.isFinite(state.cost) && <div className="small muted">{t('libExtractSpent').replace('{n}', kTokens(state.cost))}</div>}
      {state.facets.map(facet => (
        <div key={facet.key} className={`library-facet ${facet.stated ? '' : 'unstated'}`}>
          <label className="library-check strong">
            <input type="checkbox" checked={chosen.has(`f:${facet.key}`)} onChange={() => toggle(`f:${facet.key}`)} />
            <span className="grow">{aspectLabel(facet, lang)}</span>
            {!facet.stated && <span className="muted">{t('libNotStated')}</span>}
          </label>
          <AiReply className="small">{facet.summary || '—'}</AiReply>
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
          {onPage && quote.page ? <button className="link small" onClick={() => onPage(quote.page, quote.quote)}>p. {quote.page}</button> : <span className="muted">{quote.page ? `p. ${quote.page}` : '—'}</span>}
          <span className="muted">{quote.verified ? (quote.match === 'close' ? ' ≈' : ' ✓') : ' ⚠'}</span> “{quote.quote}”
        </li>
      ))}
    </ul>
  )
}

function aspectLabel({ label }, lang) {
  const pair = label.split(' · ')
  return pair.length === 2 && /[\u4e00-\u9fff]/.test(pair[1]) ? pair[lang === 'zh' ? 1 : 0] : label
}

/** 文献详情与阅读器共用同一组已确认的抽取结果。 */
export function Facets({ item, collection = item, onPage }) {
  const aspects = extractionAspects(item.researchType, collection)
  const { t, lang } = useI18n()
  const facets = item.facets ?? {}
  const shown = aspects.filter(aspect => facets[aspect.key])
  if (!shown.length) return null
  return (
    <div className="library-section">
      <div className="small strong"><TableProperties size={13} /> {t('libFacets')} {item.researchType && <span className="chip accent">{t(`libResearch_${item.researchType}`)}</span>}</div>
      {shown.map(aspect => {
        const facet = facets[aspect.key]
        return (
          <div key={aspect.key} className={`library-facet ${facet.stated ? '' : 'unstated'}`}>
            <div className="small strong">{aspectLabel(aspect, lang)}</div>
            <AiReply className="small">{facet.summary}</AiReply>
            {facet.concepts?.length > 0 && <div className="row gap-s wrap">{facet.concepts.map(name => <span key={name} className="chip">{name}</span>)}</div>}
            <Evidence list={facet.evidence} onPage={onPage} />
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
