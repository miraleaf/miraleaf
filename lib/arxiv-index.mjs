import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { statfsSync } from 'node:fs'
import { MAX_EXCERPT } from '../shared/capture.js'
import { parseArxivPage } from './arxiv-oai.mjs'

const day=86400000, offset=310*60000
const date=ms=>new Date(ms).toISOString().slice(0,10)
const dailySlot=ms=>Math.floor((ms-offset)/day)*day+offset
const tokens=value=>value.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') || ''
const searchable=r=>tokens([r.title,r.abstract,r.authors,r.categories,r.doi].join(' '))

function asCandidate(row) {
  const {id,submitted,updated,version,title,authors,abstract,venue,doi}=row
  // 原始作者字段可能含有用逗号分隔的机构列表，先去掉括号内容再拆作者。
  const names=authors.replace(/\([^()]*\)/g,' ').split(/\s*(?:,|;|\band\b)\s*/i)
    .map(name=>name.trim().slice(0,200)).filter(Boolean).slice(0,200)
  return {source:'arxiv',material:'preprint',version,updated:date(updated),updatedAt:updated,
    item:{kind:'paper',site:'arxiv',url:'https://arxiv.org/abs/'+id,pdfUrl:'https://arxiv.org/pdf/'+id,
      title:title.slice(0,500),authors:names,date:date(submitted),abstract:abstract.slice(0,MAX_EXCERPT),
      ...(venue && {venue:venue.slice(0,300)}),ids:{arxiv:id,...(doi && doi.length<=200 && {doi})}}}
}

function freeSpace(file) {
  const {bavail,bsize}=statfsSync(file)
  return bavail*bsize
}

export function openArxivIndex(file, historyDays=370, available=freeSpace) {
  const db=new DatabaseSync(file)
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL')
  db.exec('CREATE TABLE IF NOT EXISTS sync (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);'+
    "INSERT OR IGNORE INTO sync VALUES (1,'{}');"+
    'CREATE TABLE IF NOT EXISTS papers (id TEXT NOT NULL UNIQUE, stamp TEXT NOT NULL, removed TEXT,'+
    'version INTEGER, submitted INTEGER, updated INTEGER, title TEXT, abstract TEXT, authors TEXT,'+
    'categories TEXT, doi TEXT, venue TEXT, license TEXT, indexed INTEGER NOT NULL DEFAULT 0);'+
    'CREATE INDEX IF NOT EXISTS recent ON papers(updated DESC,id) WHERE removed IS NULL;'+
    'CREATE INDEX IF NOT EXISTS pending ON papers(indexed) WHERE indexed=0;')
  const fts=!!db.prepare("SELECT sqlite_compileoption_used('ENABLE_FTS5') AS supported").get().supported
  if (fts) db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS keywords USING fts5(words,content='',contentless_delete=1,tokenize='unicode61 remove_diacritics 0')")
  const state=()=>JSON.parse(db.prepare('SELECT data FROM sync WHERE id=1').get().data)
  function transaction(change) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const current=state(), before=JSON.stringify(current)
      const result=change(current)
      const after=JSON.stringify(current)
      if (before!==after) db.prepare('UPDATE sync SET data=? WHERE id=1').run(after)
      db.exec('COMMIT')
      return result
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const upsert=db.prepare('INSERT INTO papers(id,stamp,removed,version,submitted,updated,title,abstract,authors,categories,doi,venue,license) '+
    'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET stamp=excluded.stamp,removed=excluded.removed,'+
    'version=excluded.version,submitted=excluded.submitted,updated=excluded.updated,title=excluded.title,abstract=excluded.abstract,'+
    'authors=excluded.authors,categories=excluded.categories,doi=excluded.doi,venue=excluded.venue,license=excluded.license,indexed=0 '+
    'WHERE excluded.stamp>papers.stamp OR (excluded.stamp=papers.stamp AND (excluded.removed IS NOT NULL OR '+
    '(papers.removed IS NULL AND excluded.version>=papers.version)))')
  // Node 22 的部分发行版不含 FTS5。这些实例按日期索引检索，换到 Node 24 后按批补建全文索引。
  function indexBatch() {
    if (!fts) return
    const remove=db.prepare('DELETE FROM keywords WHERE rowid=?')
    const insert=db.prepare('INSERT INTO keywords(rowid,words) VALUES(?,?)')
    const done=db.prepare('UPDATE papers SET indexed=1 WHERE rowid=?')
    for (const row of db.prepare('SELECT rowid,* FROM papers WHERE indexed=0 LIMIT 2500').all()) {
      remove.run(row.rowid)
      if (!row.removed) insert.run(row.rowid,searchable(row))
      done.run(row.rowid)
    }
  }
  const ready=ms=>{
    const s=state()
    return s.coverage && s.through>=dailySlot(ms) && !s.daily ? s : null
  }
  // Node 22 可能在迭代期间回收临时 Statement，随索引实例持有它。
  const recent=db.prepare('SELECT * FROM papers WHERE removed IS NULL AND updated BETWEEN ? AND ? ORDER BY updated DESC,id')
  function search({terms,from,ms,limit=100}) {
    const s=ready(ms)
    if (!s) return null
    const phrases=[...new Set(terms.map(tokens).filter(Boolean))]
    if (!phrases.length) return null
    const partial=from<s.coverage
    const start=Date.parse(partial?s.coverage:from)
    const useFts=fts && !db.prepare('SELECT 1 FROM papers WHERE indexed=0 LIMIT 1').get()
    let rows
    if (useFts) {
      const match=phrases.map(p=>'"'+p+'"').join(' OR ')
      rows=db.prepare('SELECT p.* FROM keywords JOIN papers p ON p.rowid=keywords.rowid '+
        'WHERE keywords MATCH ? AND p.removed IS NULL AND p.updated BETWEEN ? AND ? ORDER BY p.updated DESC,p.id LIMIT ?')
        .all(match,start,ms,limit+1)
    } else {
      rows=[]
      for (const row of recent.iterate(start,ms)) {
        const text=' '+searchable(row)+' '
        if (phrases.some(p=>text.includes(' '+p+' '))) rows.push(row)
        if (rows.length>limit) break
      }
    }
    // 远端也只取最新 100 条。完整覆盖的近期窗口已经超出上限时，更早的记录不可能改变前 100 条。
    if (partial && rows.length<=limit) return null
    return {rows:rows.slice(0,limit).map(asCandidate),updatedAt:s.through,truncated:rows.length>limit,local:true}
  }

  function claim(now) {
    return transaction(s=>{
      if (s.lease?.until>now || s.retryAt>now) return null
      if (s.error==='low_disk') {
        delete s.error
        delete s.retryAt
      }
      const kind=!s.through || s.through<dailySlot(now) ? 'daily' : 'history'
      const horizon=date(now-historyDays*day)
      if (kind==='history' && s.coverage<=horizon && (!fts || !db.prepare('SELECT 1 FROM papers WHERE indexed=0 LIMIT 1').get())) return null
      // 先暂停历史回填，给日常同步和用户文件预留空间。
      if (available(file)<(kind==='daily'?2:3)*1024**3) {
        s.error='low_disk'
        s.retryAt=now+15*60000
        return null
      }
      indexBatch()
      if (kind==='history' && s.coverage<=horizon) return null
      const batch=s[kind]??=kind==='daily'
        ? {from:s.through ? date(s.through) : date(now-Math.min(35,historyDays)*day)}
        : {from:date(Math.max(Date.parse(horizon),Date.parse(s.coverage)-35*day)),until:date(Date.parse(s.coverage)-day)}
      if (batch.expires && batch.expires<=now) resetPage(batch)
      const lease=s.lease={id:randomUUID(),kind,until:now+180000}
      return {id:lease.id,kind,params:batch.token ? {resumptionToken:batch.token} :
        {metadataPrefix:'arXivRaw',from:batch.from,...(batch.until && {until:batch.until})}}
    })
  }
  function resetPage(batch) {
    for (const field of ['token','expires','anchor','pages']) delete batch[field]
  }
  function apply(id,xml,now) {
    const page=parseArxivPage(xml)
    return transaction(s=>{
      if (s.lease?.id!==id || s.lease.until<=now) throw Error('expired_lease')
      const kind=s.lease.kind, batch=s[kind]
      if (batch.token && (batch.token===page.token || !page.records.length)) throw Error('bad_token')
      if (page.responseAt>now+600000 || date(page.responseAt)<batch.from) throw Error('invalid_oai')
      batch.anchor??=page.responseAt
      for (const r of page.records) {
        if (r.stamp<batch.from || (batch.until && r.stamp>batch.until)) throw Error('invalid_oai')
        upsert.run(r.id,r.stamp,r.removed??null,r.version??null,r.submittedAt??null,r.updatedAt??null,r.title??null,
          r.abstract??null,r.authors??null,r.categories??null,r.doi??null,r.venue??null,r.license??null)
      }
      indexBatch()
      batch.pages=(batch.pages||0)+1
      delete s.lease
      delete s.error
      delete s.retryAt
      s.failures=0
      if (page.token) {
        batch.token=page.token
        batch.expires=page.expires
      } else {
        // 用第一页服务器日期作为下次增量起点，包含边界日，跨午夜的翻页不会漏掉并发更新。
        if (kind==='daily') {
          s.through=Math.max(s.through||0,batch.anchor)
          if (s.through<dailySlot(now)) s.retryAt=now+15*60000
        }
        if (!s.coverage || batch.from<s.coverage) s.coverage=batch.from
        delete s[kind]
      }
      return {kind,records:page.records.length,pages:batch.pages,complete:!page.token}
    })
  }
  function fail(id,error,now,retryAfterMs) {
    transaction(s=>{
      if (s.lease?.id!==id) return
      if (error==='bad_token') resetPage(s[s.lease.kind])
      delete s.lease
      if (error==='stopped') return
      s.error=error
      s.failures=(s.failures||0)+1
      s.retryAt=now+Math.max(retryAfterMs||0,Math.min(3600000,60000*2**Math.min(6,s.failures-1)))
    })
  }
  function status() {
    const s=state()
    return {papers:db.prepare('SELECT COUNT(*) n FROM papers WHERE removed IS NULL').get().n,
      removed:db.prepare('SELECT COUNT(*) n FROM papers WHERE removed IS NOT NULL').get().n,
      coverage:s.coverage??null,through:s.through??null,retryAt:s.retryAt??null,error:s.error??null,
      dailyPages:s.daily?.pages||0,historyPages:s.history?.pages||0,fts}
  }
  return {claim,apply,fail,status,search,close:()=>db.close()}
}
