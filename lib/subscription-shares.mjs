import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { id, requireValue } from './model.mjs'
import { subscriptionDraft } from '../shared/discovery.js'
import { localizedPath, publicLanguage } from '../shared/public-pages.js'

const translated = limit => z.object({ en:z.string().trim().min(1).max(limit), zh:z.string().trim().min(1).max(limit) })
const officialEntry = z.object({ feed:z.uuid(), title:translated(100), description:translated(300),
  topic:z.enum(['tactile','world-models']).optional() })
export const officialTopics = [
  { topic:'tactile', title:{zh:'触觉与机器人',en:'Tactile sensing and robotics'}, description:{
    zh:'追踪触觉数据集、视触觉传感与机器人操作研究，关注可复现的实验与开放资源。',
    en:'Follow tactile datasets, visuotactile sensing, and robot manipulation, with an emphasis on reproducible experiments and open resources.',
  } },
  { topic:'world-models', title:{zh:'世界模型',en:'World models'}, description:{
    zh:'追踪世界模型、交互式视频生成、动作条件预测及其在具身智能中的应用。',
    en:'Follow world models, interactive video generation, action-conditioned prediction, and applications in embodied AI.',
  } },
]
const directoryPageSize = 24
const publiclyListed = `json_extract(s.config,'$.visibility')='public' AND u.disabled=0`

// 分享只发布论文和评分。订阅者各有独立的阅读记录，不触发检索、模型或二次分享。
export function createSubscriptionShares({sql, own, clock, publicUrl, changed = () => {}}) {
  const url=(token,lang)=>localizedPath(String(publicUrl||'').replace(/\/+$/,'')+'/s/'+token,publicLanguage(lang))
  const following=feed=>sql.get('SELECT token FROM subscription_follows WHERE feed=?',feed)
  function editable(feed) {
    requireValue(!following(feed),'关注的订阅由原作者推送 / A followed feed is managed by its publisher',409)
  }
  function resolve(token) {
    const row=sql.get(`SELECT p.*,s.owner FROM subscription_shares p JOIN subscriptions s ON s.id=p.feed
      JOIN users u ON s.owner=u.id AND u.disabled=0 WHERE p.token=?`,token)
    requireValue(row,'该分享已关闭或不存在 / This link is no longer available',404)
    return row
  }
  // 公开活动只读取明确指定的有效分享，避免检索或公开其他人的主题。
  function activity(token) {
    if (!/^[A-Za-z0-9_-]{32}$/.test(token || '')) return
    try {
      const {plan} = resolve(token)
      return {token, name:JSON.parse(plan).name}
    } catch(error) {
      if (error.status !== 404) throw error
    }
  }
  // 只有配置列出的订阅可以成为官方专题，关闭订阅、撤销分享或停用账户后立即消失。
  function official(configured,activityToken) {
    let entries
    try { entries = JSON.parse(configured || '[]') } catch { entries = [] }
    const ids = new Set()
    const topics = (Array.isArray(entries) ? entries : []).flatMap(entry => {
      const parsed = officialEntry.safeParse(entry)
      if (!parsed.success || ids.has(parsed.data.feed)) return []
      const {feed,title,description} = parsed.data
      const label = `${title.zh} ${title.en}`
      const topic = parsed.data.topic ?? (/触觉|tactil/i.test(label) ? 'tactile' : /世界模型|world models?/i.test(label) ? 'world-models' : undefined)
      ids.add(feed)
      const row = sql.get(`SELECT p.token FROM subscription_shares p JOIN subscriptions s ON s.id=p.feed
        JOIN users u ON u.id=s.owner WHERE p.feed=? AND u.disabled=0 AND json_extract(s.config,'$.enabled')=1`,feed)
      return row ? [{token:row.token,title,description,topic}] : []
    })
    if (activityToken && !topics.some(topic=>topic.topic==='tactile' || topic.token===activityToken)) {
      const active = sql.get(`SELECT json_extract(p.plan,'$.name') AS name FROM subscription_shares p JOIN subscriptions s ON s.id=p.feed
        JOIN users u ON u.id=s.owner WHERE p.token=? AND u.disabled=0 AND json_extract(s.config,'$.enabled')=1`,activityToken)
      if (/触觉|tactil/i.test(active?.name ?? '')) topics.push({...officialTopics[0],token:activityToken})
    }
    return topics
  }
  function isPublic(feed) {
    return !!sql.get(`SELECT 1 FROM subscription_shares p JOIN subscriptions s ON s.id=p.feed
      JOIN users u ON u.id=s.owner WHERE p.feed=? AND ${publiclyListed}`,feed)
  }
  function community(official, page) {
    const rows = sql.all(`SELECT p.token,json_extract(p.plan,'$.name') AS name,json_extract(p.plan,'$.sources') AS sources,
      json_extract(s.config,'$.enabled') AS enabled FROM subscription_shares p JOIN subscriptions s ON s.id=p.feed
      JOIN users u ON u.id=s.owner WHERE ${publiclyListed} AND p.token NOT IN (SELECT value FROM json_each(?))
      ORDER BY p.created DESC,p.token LIMIT ? OFFSET ?`,JSON.stringify(official.map(topic=>topic.token)),directoryPageSize+1,(page-1)*directoryPageSize)
    return { topics:rows.slice(0,directoryPageSize).map(row=>({...row,sources:JSON.parse(row.sources || '[]')})), more:rows.length>directoryPageSize }
  }
  function describe(user,feed) {
    own(user,feed)
    editable(feed)
    const row=sql.get(`SELECT p.*, (SELECT count(*) FROM subscription_follows WHERE token=p.token) AS followers
      FROM subscription_shares p WHERE p.feed=?`,feed)
    return row ? {active:true,token:row.token,url:url(row.token,user.uiLanguage),followers:row.followers,created:row.created,plan:JSON.parse(row.plan)} : {active:false}
  }
  function share(user,feed,includeQuery=false) {
    return sql.transaction(()=>{
      const existing=describe(user,feed)
      if(existing.active) return existing
      const {name,query,weekday,time,timeZone,limit,sources}=JSON.parse(own(user,feed).config)
      // 后续编辑不会把新的关键词或私有筛选要求意外写入公开页面。
      const plan={name,weekday,time,timeZone:timeZone||'Asia/Shanghai',limit,sources,...(includeQuery?{query}:{})}
      sql.run('INSERT INTO subscription_shares(feed,token,created,plan) VALUES(?,?,?,?)',
        feed,randomBytes(24).toString('base64url'),clock(),JSON.stringify(plan))
      changed(user.id)
      return describe(user,feed)
    })
  }
  function notifyFollowers(feed) {
    const rows = sql.all(`SELECT s.owner FROM subscription_shares p JOIN subscription_follows f ON f.token=p.token
      JOIN subscriptions s ON s.id=f.feed WHERE p.feed=?`,feed)
    for (const {owner} of rows) changed(owner)
  }
  function revoke(user,feed) {
    return sql.transaction(()=>{
      own(user,feed)
      notifyFollowers(feed)
      sql.run('DELETE FROM subscription_shares WHERE feed=?',feed)
      sql.run(`UPDATE subscriptions SET config=json_remove(config,'$.visibility'),updated=max(updated+1,?)
        WHERE id=? AND json_extract(config,'$.visibility')='public'`,clock(),feed)
      changed(user.id)
      return {active:false}
    })
  }
  function latest(feed,zone) {
    // 同一天的追加推送一起交付。没有命中的日期不掩盖最近一批论文。
    return sql.all(`SELECT id,started,finished FROM subscription_runs r WHERE feed=?
      AND delivery_day(finished,?)=(SELECT delivery_day(finished,?) FROM subscription_runs last WHERE feed=?
        AND EXISTS(SELECT 1 FROM subscription_articles WHERE run=last.id) ORDER BY finished DESC LIMIT 1)
      AND EXISTS(SELECT 1 FROM subscription_articles WHERE run=r.id) ORDER BY finished,rowid`,feed,zone,zone,feed)
  }
  // 固定活动开始时已公开的一期。必须精确命中截止批次，不能退回到其他日期。
  function openingIssue(feed,zone,end) {
    if(!Number.isSafeInteger(end) || end<=0) return []
    const runs=sql.all(`SELECT r.id,r.started,r.finished,count(*) AS size FROM subscription_runs r
      JOIN subscription_articles a ON a.run=r.id WHERE r.feed=? AND r.finished<=?
      AND delivery_day(r.finished,?)=delivery_day(?,?) GROUP BY r.id ORDER BY r.finished,r.rowid`,feed,end,zone,end,zone)
    return runs.at(-1)?.finished===end ? runs : []
  }
  function preview(token,openingEnd) {
    const row=resolve(token)
    const plan=JSON.parse(row.plan)
    const runs=latest(row.feed,plan.timeZone)
    const opening=openingIssue(row.feed,plan.timeZone,openingEnd)
    const papers=sql.all(`SELECT json_extract(data,'$.item.title') AS title,json_extract(data,'$.item.url') AS url,
      json_extract(data,'$.item.date') AS date,json_extract(data,'$.source') AS source,
      json_extract(data,'$.institutions') AS institutions,json_extract(data,'$.score') AS score,count(*) OVER() AS total FROM subscription_articles
      WHERE run IN (SELECT value FROM json_each(?)) ORDER BY score DESC,date DESC,rank LIMIT 3`,JSON.stringify(runs.map(r=>r.id)))
    return {plan,latest:runs.at(-1)?.finished||null,total:papers[0]?.total||0,
      ...(opening.length?{openingCount:opening.reduce((n,r)=>n+r.size,0)}:{}),
      papers:papers.map(({title,url,date,source,score,institutions})=>({title,date,source,score,
        institutions:institutions ? JSON.parse(institutions) : [],
        url:/^https?:\/\//i.test(url)?url:undefined}))}
  }
  // 只拷贝来源书目字段，不传原订阅 ID、AI 对话、团队核验、个人判断或用量。
  function entries(run) {
    return sql.all('SELECT id,data FROM subscription_articles WHERE run=? ORDER BY rank',run).map(row=>{
      const data=JSON.parse(row.data)
      const {item,score,scores,rubric,source,material,version,updated,figure}=data
      const scoreProfile=['audit','judgment','evidence','signals'].find(k=>data[k])
      const fields=['kind','site','title','authors','date','venue','abstract','url','pdfUrl','ids','type','volume','issue','pages','publisher']
      const metadata={authors:[],...Object.fromEntries(fields.filter(k=>item[k]!=null).map(k=>[k,item[k]]))}
      const article={item:metadata,score,scores,scoreProfile,hasSignals:!!data.signals,rubric,source,material,version,updated,links:[],matches:[],
        institutions:data.institutions || [],institutionSource:data.institutionSource,figureChecked:1}
      return {sourceId:row.id,article,figure}
    })
  }
  function deliver(feed,config,run,rows) {
    if(!rows.length) return
    const issue=id()
    const summary={config,sources:[],count:rows.length,shared:true}
    sql.run('INSERT INTO subscription_runs(id,feed,started,finished,summary) VALUES(?,?,?,?,?)',
      issue,feed,run.started,run.finished,JSON.stringify(summary))
    rows.forEach(({sourceId,article,figure},i)=>{
      const key=id()
      const record={...article}
      if(figure?.thumbnail) {
        const path='/api/subscriptions/'+feed+'/articles/'+key+'/figure/'
        record.figure={source:figure.source,caption:figure.caption,image:path+'preview',thumbnail:path+'thumb'}
      } else if(figure && /^https:\/\//i.test(figure.image)) {
        record.figure={image:figure.image,source:figure.source,caption:figure.caption}
      }
      sql.run('INSERT INTO subscription_articles(id,run,rank,aliases,version,data) VALUES(?,?,?,?,?,?)',
        key,issue,i+1,'[]',article.version??null,JSON.stringify(record))
      // 图片副本只存关联，避免每个关注者重复占用整套图像空间。
      if(figure?.thumbnail) sql.run('INSERT INTO subscription_figure_refs(article,original) VALUES(?,?)',key,sourceId)
    })
  }
  function follow(user,token,openingEnd) {
    return sql.transaction(()=>{
      const row=resolve(token)
      if(row.owner===user.id) return {id:row.feed,existing:true}
      const prior=sql.get(`SELECT f.feed FROM subscription_follows f JOIN subscriptions s ON s.id=f.feed
        WHERE s.owner=? AND f.token=?`,user.id,token)
      if(prior) return {id:prior.feed,existing:true}
      const plan=JSON.parse(row.plan)
      const now=clock(), feed=id()
      const config={...subscriptionDraft(user.uiLanguage==='zh'?'zh':'en',plan.timeZone,now),...plan,enabled:false}
      sql.run('INSERT INTO subscriptions(id,owner,config,next_run,updated) VALUES(?,?,?,NULL,?)',feed,user.id,JSON.stringify(config),now)
      sql.run('INSERT INTO subscription_follows(feed,token) VALUES(?,?)',feed,token)
      const initial=openingIssue(row.feed,plan.timeZone,openingEnd)
      // 首期和最近一期可能完全或部分重叠，每个批次只复制一次。
      const runs=new Map([...initial,...latest(row.feed,plan.timeZone)].map(run=>[run.id,run]))
      for(const run of runs.values()) deliver(feed,config,run,entries(run.id))
      changed(user.id, row.owner)
      return {id:feed,existing:false}
    })
  }
  function distribute(feed,job) {
    const recipients=sql.all(`SELECT s.id,s.owner,s.config FROM subscription_shares p JOIN subscription_follows f ON f.token=p.token
      JOIN subscriptions s ON s.id=f.feed WHERE p.feed=?`,feed)
    if(!recipients.length) return
    const run=sql.get('SELECT id,started,finished FROM subscription_runs WHERE feed=? AND id=?',feed,job)
    const rows=entries(job)
    for(const dest of recipients) {
      deliver(dest.id,JSON.parse(dest.config),run,rows)
      changed(dest.owner)
    }
  }
  return {share,describe,revoke,preview,follow,editable,distribute,notifyFollowers,activity,official,isPublic,community}
}
