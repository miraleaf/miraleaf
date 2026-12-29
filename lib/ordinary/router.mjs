import { HttpError } from '../model.mjs'
import { listTemplates } from '../templates.mjs'
import { dispatch } from './client.mjs'
import { handlers } from './handlers.mjs'

// 这里是稳定的权限和数据边界。路由、签入、CSRF、令牌范围及资源 ID 由主服务控制。
// 新 API 只能在本次授权下请求一次绑定操作，所有模型、配额、事务和事件仍使用同一套实例。
export function mountOrdinary(app,{config,auth,signedIn,fullScope,libraryScope,wrap,sql,quota,
  library,libraryRequests,subscriptions,createProject}) {
  const root=config.env?.MIRALEAF_API_SOCKET_DIR
  const registered=new Set()
  const queryKeys={items:['q','kind'],issue:['run'],inbox:['view','feed','after','q','timeZone','sort']}
  function route(method,path,action,run,scope=fullScope) {
    if (!Object.hasOwn(handlers,action)) throw Error('Missing API handler '+action)
    registered.add(action)
    app[method]('/api'+path,signedIn,scope,wrap(async(req,res)=>{
      const params=req.query
      const query=Object.fromEntries((queryKeys[action]||[]).filter(key=>Object.hasOwn(params,key)).map(key=>[key,params[key]]))
      const body=method==='get' ? undefined : req.body
      const result=await dispatch(root,action,{body,query},input=>{
        // 在跨进程等待期间，原会话可能被注销，令牌也可能被撤销。
        if (root) {
          const current=auth.identify(req)
          if (current?.user?.id!==req.user.id || current.token?.id!==req.token?.id ||
              current.token?.scope!==req.token?.scope || current.token?.projectId!==req.token?.projectId) {
            throw new HttpError(401,'请重新登录 / sign in again')
          }
          req.user=current.user
        }
        return run(req.user,req.params,input)
      })
      if (root) res.set('X-Miraleaf-API',result.id)
      res.status(result.status).json(result.data)
    }))
  }
  route('get','/projects','projects',user=>sql.all(`SELECT p.id, p.name, p.updated, p.created, m.role, u.name AS ownerName,
        (SELECT COUNT(*) FROM members WHERE project_id=p.id) AS members,
        (SELECT COUNT(*) FROM proposals WHERE project_id=p.id AND status='open') +
        (SELECT COUNT(*) FROM file_proposals WHERE project_id=p.id AND status='open') AS pendingEdits,
        (SELECT COUNT(*) FROM proposals WHERE project_id=p.id AND status='open' AND source='user' AND user_id=m.user_id) AS mySuggestions,
        (SELECT COALESCE(MAX(seq), 0) FROM history WHERE project_id=p.id) AS activityHead
      FROM projects p JOIN members m ON m.project_id=p.id AND m.user_id=? JOIN users u ON u.id=p.owner
      ORDER BY p.updated DESC`,user.id))
  route('post','/projects','createProject',(u,p,b)=>createProject(u,b))
  route('get','/templates','templates',()=>listTemplates())
  route('get','/account','account',u=>quota.summary(u))
  route('patch','/account/preferences','preferences',(u,p,b)=>{
    if (b.uiLanguage) sql.run('UPDATE users SET ui_language=? WHERE id=?',b.uiLanguage,u.id)
    if (b.agentLanguage) sql.run('UPDATE users SET agent_language=? WHERE id=?',b.agentLanguage,u.id)
    return {uiLanguage:b.uiLanguage ?? u.uiLanguage,agentLanguage:b.agentLanguage ?? u.agentLanguage}
  })

  const lib=(method,path,name,run,scope)=>route(method,'/library'+path,name,run,scope)
  const collection='/collections/:collectionId'
  const item='/items/:itemId'
  const requests=collection+'/requests'
  lib('get',requests,'questions',(u,p)=>libraryRequests.history(u,p.collectionId))
  lib('post',requests,'askCollection',(u,p,b)=>libraryRequests.ask(u,p.collectionId,b))
  lib('delete',requests+'/:requestId','cancelQuestion',(u,p)=>libraryRequests.cancel(u,p.collectionId,p.requestId))
  lib('get','','library',u=>({
    collections:library.collections(u),personal:library.personal(u.id),invitations:library.invitations(u),
    extractions:quota.feature(u,'extractions'),remaining:quota.aiRemaining(u),
  }),libraryScope)
  lib('post','/collections','createCollection',(u,p,b)=>library.createCollection(u,b.name))
  lib('patch',collection,'renameCollection',(u,p,b)=>{library.renameCollection(u,p.collectionId,b.name)})
  lib('delete',collection,'deleteCollection',(u,p)=>{library.removeCollection(u,p.collectionId)})
  lib('get',collection+'/members','members',(u,p)=>library.members(u,p.collectionId))
  lib('delete',collection+'/members/:userId','removeMember',(u,p)=>{library.removeMember(u,p.collectionId,p.userId)})
  lib('post','/invitations/:collectionId/accept','accept',(u,p)=>library.acceptInvitation(u,p.collectionId))
  lib('delete','/invitations/:collectionId','decline',(u,p)=>{library.declineInvitation(u,p.collectionId)})
  lib('get',collection+'/items','items',(u,p,b)=>library.items(u,p.collectionId,b),libraryScope)
  lib('post',collection+'/items','save',(u,p,b)=>library.save(u,p.collectionId,b),libraryScope)
  lib('post','/capture','capture',async(u,p,b)=>{
    let item=b.item
    if (b.resolve) item={...item,...await library.resolve(b.resolve).catch(()=>({}))}
    if (b.link && /\.pdf($|[?#])/i.test(b.item.url ?? '')) item.pdfUrl??=b.item.url
    return library.save(u,b.collectionId ?? library.personal(u.id),item)
  },libraryScope)
  for (const path of ['/resolve','/lookup']) lib('post',path,'resolve',(u,p,b)=>library.resolve(b),libraryScope)
  lib('post','/arxiv-batch','lookup',(u,p,b)=>subscriptions.lookup(b))
  lib('post',collection+'/batch','batch',(u,p,b)=>library.saveBatch(u,p.collectionId,b))
  lib('get',item,'item',(u,p)=>library.get(u,p.itemId),libraryScope)
  lib('get',item+'/zotero','zotero',(u,p)=>library.zotero.detail(u,p.itemId),libraryScope)
  lib('patch',item,'updateItem',(u,p,b)=>library.update(u,p.itemId,b),libraryScope)
  lib('delete',item,'deleteItem',(u,p)=>{library.remove(u,p.itemId)},libraryScope)
  lib('post',item+'/copy','copy',(u,p,b)=>library.copy(u,p.itemId,b.collectionId))
  lib('get',collection+'/links','links',(u,p)=>library.links(u,p.collectionId),libraryScope)
  lib('post',collection+'/links','link',(u,p,b)=>library.link(u,p.collectionId,b))
  lib('delete',collection+'/links','unlink',(u,p,b)=>{library.unlink(u,p.collectionId,b)})
  lib('get',item+'/annotations','annotations',(u,p)=>library.annotations(u,p.itemId))
  lib('post',item+'/annotations','annotate',(u,p,b)=>library.annotate(u,p.itemId,b))
  lib('patch','/annotations/:annotationId','updateAnnotation',(u,p,b)=>library.updateAnnotation(u,p.annotationId,b))
  lib('delete','/annotations/:annotationId','deleteAnnotation',(u,p)=>{library.removeAnnotation(u,p.annotationId)})
  lib('get',item+'/chat','chat',(u,p)=>library.chatHistory(u,p.itemId))
  lib('post',item+'/ask','ask',(u,p,b)=>library.ask(u,p.itemId,{...b,language:u.agentLanguage}))
  lib('post',item+'/extract','extract',(u,p,b)=>library.extract(u,p.itemId,{...b,language:u.agentLanguage}))
  lib('post',item+'/extract/apply','applyExtraction',(u,p,b)=>library.applyExtraction(u,p.itemId,b))
  lib('get',item+'/references','references',(u,p)=>library.references(u,p.itemId),libraryScope)
  lib('put',item+'/references','setReferences',(u,p,b)=>library.setReferences(u,p.itemId,b))
  lib('get',collection+'/relations','relations',(u,p)=>library.relations(u,p.collectionId))
  lib('put',collection+'/aspects','aspects',(u,p,b)=>library.setAspects(u,p.collectionId,b.aspects))

  const feed=(method,path,name,run)=>route(method,'/subscriptions'+path,name,run)
  const sharing=subscriptions.sharing
  feed('get','/:feed/share','shareInfo',(u,p)=>sharing.describe(u,p.feed))
  feed('post','/:feed/share','share',(u,p,b)=>sharing.share(u,p.feed,b.includeQuery))
  feed('delete','/:feed/share','unshare',(u,p)=>sharing.revoke(u,p.feed))
  feed('get','','subscriptions',u=>subscriptions.list(u))
  feed('post','','subscribe',(u,p,b)=>subscriptions.configure(u,b))
  feed('post','/adjust','adjust',(u,p,b)=>subscriptions.adjust(u,b))
  feed('get','/inbox','inbox',(u,p,b)=>subscriptions.inbox(u,b))
  feed('post','/seen','seen',(u,p,b)=>subscriptions.markPage(u,b))
  feed('get','/:feed','issue',(u,p,b)=>subscriptions.issue(u,p.feed,b))
  feed('put','/:feed','configure',(u,p,b)=>subscriptions.configure(u,b,p.feed))
  feed('delete','/:feed','unsubscribe',(u,p)=>subscriptions.remove(u,p.feed))
  feed('post','/:feed/run','run',(u,p)=>subscriptions.start(u,p.feed))
  feed('post','/:feed/articles/:article/figure','figure',(u,p)=>subscriptions.figure(u,p.feed,p.article))
  feed('post','/:feed/articles/:article','mark',(u,p,b)=>subscriptions.mark(u,p.feed,p.article,b))
  if (registered.size!==Object.keys(handlers).length) throw Error('Unbound API handler')
}
