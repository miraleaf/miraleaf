import { z } from 'zod'
import { parse, uuid } from '../model.mjs'

export function mountSubscriptions(app, { signedIn, fullScope, subscriptions, wrap }) {
  const base = '/api/subscriptions'
  const route = (method, path, action, status = 200) => app[method](base + path, signedIn, fullScope, wrap(async (req, res) => {
    const data = await action(req.user, req.params.feed, req)
    res.status(status).json(data)
  }))
  route('get', '', user => subscriptions.list(user))
  route('post', '', (user, _, req) => subscriptions.configure(user, req.body), 201)
  route('post', '/adjust', (user, _, req) => subscriptions.adjust(user, req.body))
  route('get', '/inbox', (user, _, req) => subscriptions.inbox(user, parse(z.object({
    view: z.enum(['all','unread','later','saved']).default('all'), feed: uuid.optional(), after: uuid.optional(),
    q: z.string().trim().max(160).optional(), sort: z.enum(['latest','score']).default('latest'),
  }), req.query)))
  route('post', '/seen', (user, _, req) => subscriptions.markPage(user,
    parse(z.object({ ids: z.array(uuid).min(1).max(40), seen: z.boolean() }), req.body)))
  route('get', '/:feed', (user, feed, req) => subscriptions.issue(user, feed, req.query.run && parse(uuid, req.query.run)))
  route('put', '/:feed', (user, feed, req) => subscriptions.configure(user, req.body, feed))
  route('delete', '/:feed', (user, feed) => subscriptions.remove(user, feed))
  route('post', '/:feed/run', (user, feed) => subscriptions.start(user, feed), 202)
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
