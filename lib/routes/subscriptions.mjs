import { z } from 'zod'
import { parse, uuid } from '../model.mjs'

export function mountSubscriptions(app, { config, signedIn, fullScope, subscriptions, wrap }) {
  const base = '/api/subscriptions'
  const token=z.string().regex(/^[a-zA-Z0-9_-]{32}$/)
  // 活动首期只能由部署配置指定，不能接受访客提供的日期或推送编号。
  const activityIssue=(req,activity)=>activity && req.params.token===config?.env?.MIRALEAF_ACTIVITY_SHARE
    ? Number(config.env.MIRALEAF_ACTIVITY_ISSUE) : undefined
  app.get('/api/shared/subscriptions/:token',wrap(async(req,res)=>{
    res.set('Cache-Control','private, no-store')
    const preview=subscriptions.sharing.preview(parse(token,req.params.token),activityIssue(req,req.query.activity==='1'))
    const official=subscriptions.sharing.official(config?.env?.MIRALEAF_OFFICIAL_SUBSCRIPTIONS,config?.env?.MIRALEAF_ACTIVITY_SHARE)
      .find(topic=>topic.token===req.params.token)
    res.json(official ? {...preview,officialTitle:official.title} : preview)
  }))
  app.post('/api/shared/subscriptions/:token/follow',signedIn,fullScope,wrap(async(req,res)=>{
    const {activity}=parse(z.strictObject({confirm:z.literal(true),activity:z.literal(true).optional()}),req.body)
    res.json(subscriptions.sharing.follow(req.user,parse(token,req.params.token),activityIssue(req,activity)))
  }))
  app.get(base+'/:feed/articles/:article/document/:kind',signedIn,fullScope,wrap(async(req,res)=>{
    const {feed,article,kind} = parse(z.object({feed:uuid,article:uuid,kind:z.enum(['pdf','html'])}),req.params)
    const controller = new AbortController()
    res.on('close',()=>controller.abort())
    const bytes = await subscriptions.document(req.user,feed,article,kind,controller.signal)
    res.set('Cache-Control','private, no-store')
    res.set('Content-Security-Policy', "sandbox; default-src 'none'")
    // 上游内容只作为数据读取。该域上永远不执行远端文档。
    res.type('application/octet-stream').send(bytes)
  }))
  app.get(base+'/:feed/articles/:article/figure/:size',signedIn,fullScope,wrap(async (req,res)=>{
    const {feed,article,size} = req.params
    const bytes = subscriptions.figureFile(req.user,feed,article,parse(z.enum(['preview','thumb']),size))
    res.set('Cache-Control','private, no-cache').type('image/webp').send(bytes)
  }))
}
