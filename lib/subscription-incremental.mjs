import { createHash } from 'node:crypto'
import { articleAliases } from '../shared/discovery.js'

const hash = s => createHash('sha256').update(s).digest('base64url')
const keys = item => articleAliases(item).map(hash)
const normalize = s => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}%]+/gu,' ').trim()
const sentences = text => text.split(/(?<=[.!?。！？])(?:\s+|(?=[^\x00-\x7f]))|\n+/).map(normalize).filter(Boolean)

// 只把可能含新事实的句子交给模型做第二道判断。纯重排、拼写、版本号或发布计划不触发。
export function materialChange(previous,current) {
  if (!previous || !current || normalize(previous)===normalize(current)) return false
  const old = sentences(previous)
  const facts = /\b(?:experiments?|trials?|evaluation|benchmarks?|datasets?|ablation|open source|released?|weights|published|accepted|outperforms?|improves?|achiev\w+|state of the art|introduce|propose|measured|results?|accuracy|success rate|code is (?:now )?available)\b|实验|发布|开源|基准|数据集|新增|录用|提升|准确率|成功率/i
  return sentences(current).some(line=>{
    if (old.includes(line) || !facts.test(line) || /\b(?:will|plan to|roadmap|coming soon|typo|formatting|minor edits?|proofread|submitted to|not accepted)\b|计划|即将|排版|勘误|错别字|尚未/.test(line)) return false
    const words = line.split(' ')
    return old.every(before=>{
      if (before.includes(line)) return false
      const original = new Set(before.split(' '))
      const added = words.filter(w=>!original.has(w))
      return added.length>=3 || added.some(w=>/\d|^released$|^accepted$|发布|实验|录用|开源/.test(w))
    })
  })
}

// 使用该来源最近一次完整筛选的进度。旧版仅存已推文章，不能把旧批次伪装成逐篇缓存命中。
export function cursorsFor(sql,feed,config,topicKey) {
  const cursors = new Map()
  const history = sql.all("SELECT started,json_extract(summary,'$.config.query') AS query,json_extract(summary,'$.config.must') AS must,"+
    "json_extract(summary,'$.sources') AS sources,json_extract(summary,'$.incremental') AS progress "+
    "FROM subscription_runs WHERE feed=? AND json_extract(summary,'$.config.semantic')=1 AND "+
    "json_extract(summary,'$.reviewed') IS NOT NULL AND NOT COALESCE(json_extract(summary,'$.screening.partial'),0) "+
    "AND NOT COALESCE(json_extract(summary,'$.matchFailed'),0) AND NOT COALESCE(json_extract(summary,'$.failed'),0) ORDER BY started DESC,rowid DESC",feed)
  const topic = topicKey(config)
  for (const old of history) {
    if (topicKey(old)!==topic) continue
    for (const source of JSON.parse(old.sources || '[]')) {
      if (cursors.has(source.source) || !config.sources.includes(source.source) || source.error || source.stale) continue
      cursors.set(source.source,{at:old.started,versionAt:source.latestVersionAt,legacy:!old.progress})
    }
    if (cursors.size===config.sources.length) break
  }
  return cursors
}

export function screeningLog(sql,feed,cursors,previous) {
  const pending = new Map()
  const stats = {active:cursors.size>0,cacheHits:0,baseline:0,minor:0,updates:0,added:0,queued:0}
  const reviewed = new Set()
  const remember = (row,aliases,prior,state) => {
    const work = prior?.work || aliases[0]
    if (!work) return
    pending.set(row,{aliases,work,state,version:row.version ?? 0,abstract:row.item.abstract?.slice(0,2000) || ''})
  }
  function filter(rows) {
    const aliases = new Map(rows.map(row=>[row,keys(row.item)]))
    const entries = sql.all('SELECT a.alias,w.work,w.state,w.version,w.abstract FROM subscription_screenings a '+
      'JOIN subscription_screenings w ON w.feed=a.feed AND w.alias=a.work WHERE a.feed=? AND a.alias IN (SELECT value FROM json_each(?))',
      feed,JSON.stringify([...aliases.values()].flat()))
    const lookup = new Map(entries.map(row=>[row.alias,row]))
    const pool = []
    for (const row of rows) {
      const ids = aliases.get(row)
      const prior = ids.map(key=>lookup.get(key)).find(Boolean)
      const arxiv = row.item.ids?.arxiv
      const cursor = cursors.get(row.source)
      const last = prior?.abstract || previous.get(arxiv)
      if (prior && prior.state!=='pending' && !(row.version>prior.version)) {
        if (prior.state==='reviewed') stats.cacheHits++
        else stats.baseline++
        continue
      }
      if (row.version>1 && (prior || previous.has(arxiv))) {
        if (!materialChange(last,row.item.abstract?.slice(0,2000))) {
          stats.minor++
          continue
        }
        previous.set(arxiv,last)
        stats.updates++
      } else if (!prior && cursor) {
        // arXiv 已公布批次按版本时间比较，不能用抓取时刻代替；日期型索引保留同日迟到的新记录。
        const day = new Date(cursor.at).toISOString().slice(0,10)
        const older = row.updatedAt ? row.updatedAt<=(cursor.versionAt || cursor.at) :
          row.updated<day || (cursor.legacy && row.updated===day)
        if (older || (row.version>1 && row.item.date<day)) {
          stats.baseline++
          remember(row,ids,null,'baseline')
          continue
        }
        stats.added++
      } else stats.added++
      pool.push(row)
      remember(row,ids,prior,'pending')
    }
    return pool
  }
  function commit(partial) {
    // 此函数只在任务仍持有租约的发布事务内调用。成功批次即使零入选，也保留全批记录。
    for (const [row,entry] of pending) {
      const {aliases,work,version,abstract} = entry
      let state = reviewed.has(row) ? 'reviewed' : entry.state
      if (state==='pending') {
        if (partial) continue
        if (!cursors.has(row.source)) state='baseline'
        else {
          stats.queued++
          // 超出本期上限的新增留待下一期，修订则保留旧摘要以便重试。
          if (row.version>1) continue
        }
      }
      sql.run('INSERT OR REPLACE INTO subscription_screenings(feed,alias,work,state,version,abstract) VALUES(?,?,?,?,?,?)',
        feed,work,work,state,version,abstract)
      for (const key of aliases) if (key!==work) sql.run('INSERT OR IGNORE INTO subscription_screenings(feed,alias,work) VALUES(?,?,?)',feed,key,work)
    }
  }
  return {stats,filter,previous,commit,complete:batch=>batch.forEach(row=>reviewed.add(row))}
}
