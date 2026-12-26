import { z } from 'zod'
import { inboxPageSize, inboxSearchLimit, inboxSorts, inboxViews } from '../../shared/subscription-inbox.js'
import { parse, uuid } from '../model.mjs'

export function mountSubscriptions(app, { config, signedIn, fullScope, subscriptions, wrap }) {
  const base = '/api/subscriptions'
  const route = (method, path, action, status = 200) => app[method](base + path, signedIn, fullScope, wrap(async (req, res) => {
    const data = await action(req.user, req.params.feed, req)
    res.status(status).json(data)
  }))
  const token=z.string().regex(/^[a-zA-Z0-9_-]{32}$/)
  // 活动首期只能由部署配置指定，不能接受访客提供的日期或推送编号。
  const activityIssue=(req,activity)=>activity && req.params.token===config?.env?.MIRALEAF_ACTIVITY_SHARE
    ? Number(config.env.MIRALEAF_ACTIVITY_ISSUE) : undefined
  route('get','/:feed/share',(user,feed)=>subscriptions.sharing.describe(user,feed))
  route('post','/:feed/share',(user,feed,req)=>{
    const {includeQuery}=parse(z.strictObject({confirm:z.literal(true),includeQuery:z.boolean().default(false)}),req.body)
    return subscriptions.sharing.share(user,feed,includeQuery)
  })
  route('delete','/:feed/share',(user,feed)=>subscriptions.sharing.revoke(user,feed))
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
  route('get', '', user => subscriptions.list(user))
  route('post', '', (user, _, req) => subscriptions.configure(user, req.body), 201)
  route('post', '/adjust', (user, _, req) => subscriptions.adjust(user, req.body))
  route('get', '/inbox', (user, _, req) => subscriptions.inbox(user, parse(z.object({
    view: z.enum(inboxViews).default('all'), feed: uuid.optional(), after: uuid.optional(),
    q: z.string().trim().max(inboxSearchLimit).optional(), timeZone:z.string().max(80).optional(), sort: z.enum(inboxSorts).default('score'),
  }), req.query)))
  route('post', '/seen', (user, _, req) => subscriptions.markPage(user,
    parse(z.object({ ids: z.array(uuid).min(1).max(inboxPageSize), seen: z.boolean() }), req.body)))
  route('get', '/:feed', (user, feed, req) => subscriptions.issue(user, feed, req.query.run && parse(uuid, req.query.run)))
  route('put', '/:feed', (user, feed, req) => subscriptions.configure(user, req.body, feed))
  route('delete', '/:feed', (user, feed) => subscriptions.remove(user, feed))
  route('post', '/:feed/run', (user, feed) => subscriptions.start(user, feed), 202)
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
  route('post', '/:feed/articles/:article/figure', (user, feed, req) => subscriptions.figure(user, feed, req.params.article))
  app.get(base+'/:feed/articles/:article/figure/:size',signedIn,fullScope,wrap(async (req,res)=>{
    const {feed,article,size} = req.params
    const bytes = subscriptions.figureFile(req.user,feed,article,parse(z.enum(['preview','thumb']),size))
    res.set('Cache-Control','private, no-cache').type('image/webp').send(bytes)
  }))
  route('post', '/:feed/articles/:article', (user, feed, req) => subscriptions.mark(user, feed, req.params.article,
    parse(z.union([z.strictObject({ seen: z.boolean() }), z.strictObject({ starred: z.boolean() }),
      z.strictObject({ collectionId: uuid })]), req.body)))
}
