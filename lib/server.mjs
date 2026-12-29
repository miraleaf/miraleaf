import { expireVisitors } from './visitors.mjs'
import { expireCaptures } from './routes/captures.mjs'
import http from 'node:http'
import { attachRealtime } from './realtime.mjs'
import { createApp } from './app.mjs'
import { createAuth } from './auth.mjs'
import { createBlobs } from './blobs.mjs'
import { DocManager } from './collab.mjs'
import { createComments } from './comments.mjs'
import { createBuilds } from './builds.mjs'
import { createSnippets } from './snippets.mjs'
import { createBus } from './events.mjs'
import { createOntology } from './ontology.mjs'
import { createLibrary } from './library.mjs'
import { outboundFetch } from './net.mjs'
import { createGithub } from './github.mjs'
import { createLibraryAi } from './library-ai.mjs'
import { createDiscovery } from './discovery.mjs'
import { createArxivApi } from './arxiv-api.mjs'
import { createArxivMirror } from './arxiv-mirror.mjs'
import { createSubscriptions } from './subscriptions.mjs'
import { createInsights } from './openreview.mjs'
import { createProjects } from './projects.mjs'
import { createProposals } from './proposals.mjs'
import { openStore } from './store.mjs'
import { createQuota } from './quota.mjs'
import { loadPlugins } from './plugins.mjs'
import { setServerBundles } from './agent/playbooks.mjs'
import { createMcp } from './agent/mcp.mjs'
import { createAgent } from './agent/index.mjs'
import { createRequests } from './agent/requests.mjs'

/** Assemble every service and return a started HTTP server. */
export async function startServer(config, { listen = true, githubFetch } = {}) {
  // What a deployment adds without changing this code: lib/plugins/ (none in a plain install).
  const env = config.env ?? process.env
  const plugins = await loadPlugins(undefined, env)
  plugins.configure(config, env)
  // The agent plugins of this server, read once: a folder that cannot be read stops the start with the reason.
  setServerBundles(config.agentPlugins ?? [])
  const sql = openStore(config.dataDir)
  plugins.migrate(sql.db)
  // MIRALEAF_ADMIN_EMAILS promotes the accounts that exist when the server starts. Signing up with a listed address
  // later does not make anyone admin: addresses are not verified, so whoever signed up first would get it.
  for (const email of config.admins) {
    if (sql.run('UPDATE users SET is_admin=1 WHERE email=? AND is_admin=0', email).changes) console.log(`[auth] ${email} is now an admin (MIRALEAF_ADMIN_EMAILS)`)
  }
  if (!sql.hasAccounts() && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(config.publicUrl)) {
    console.warn(`[auth] no accounts yet: the first person to sign up at ${config.publicUrl} becomes admin. Sign up now, or create the admin with \`node bin/miraleaf.mjs user --email … --password … --admin\`.`)
  }
  const blobs = createBlobs(sql)
  blobs.migrate()
  const bus = createBus()
  const autosave = new Map()
  let projects
  let builds
  const docs = new DocManager(sql, {
    onSaved(projectId, fileId, actor) {
      builds?.noteEdit(projectId)
      // The text of a file changed (typing in an editor, a block saved on the Visual page or a phone, an accepted proposal):
      // whoever shows the paper without being on that file's collaboration socket reads it again. `by` is who changed it.
      bus.emit(projectId, { type: 'text', fileId, by: actor ?? null })
      // An automatic version at most every 30 minutes of active editing.
      const last = autosave.get(projectId) ?? sql.get('SELECT MAX(created) AS created FROM versions WHERE project_id=? AND auto=1', projectId)?.created
      const lastMs = typeof last === 'number' ? last : last ? Date.parse(last) : 0
      if (Date.now() - lastMs > 30 * 60_000) {
        autosave.set(projectId, Date.now())
        setImmediate(() => { try { projects.saveVersion(projectId, null, '自动保存 / autosave', true) } catch (error) { console.warn('[autosave]', error.message) } })
      }
    },
  })
  projects = createProjects(sql, docs, bus, blobs)
  const cleanVisitors = () => expireVisitors(sql, docs, autosave)
  cleanVisitors()
  blobs.collect()
  expireCaptures(sql)
  const collector = setInterval(() => { try { expireCaptures(sql); blobs.collect(); app.locals.expireExperience?.(); app.locals.expireFeedback?.() } catch (error) { console.warn('[blobs]', error.message) } }, 60 * 60_000)
  collector.unref()
  const auth = createAuth(sql, config)
  const quota = plugins.createQuota(config, sql) ?? createQuota(config, sql)
  builds = createBuilds(sql, projects, bus, blobs)
  const snippets = await createSnippets({ config, projects, docs, blobs, builds })
  const comments = createComments(sql, docs, bus)
  const proposals = createProposals(sql, docs, bus, { projects })
  const ontology = createOntology(sql, docs, projects, bus)
  const ai = createLibraryAi(config, quota)
  const lookup = outboundFetch(config.proxy)
  const arxivApi = createArxivApi(lookup)
  const mirror = config.arxivSync==='off' ? null : createArxivMirror({dataDir:config.dataDir, arxivApi, days:config.arxivDays})
  const library = createLibrary(sql, quota, { ai, projects, bus, arxivApi, googleBooksKey: config.googleBooksKey, fetch: lookup })
  const subscriptions = createSubscriptions({ sql, library, ai, bus, publicUrl:config.publicUrl, publicTokenRate: config.publicTokenRate,
    discovery: createDiscovery(lookup,{arxivApi, mirror, sites:JSON.parse(config.env?.MIRALEAF_SUBSCRIPTION_SITES || '[]')}) })
  const insights = createInsights({ config, sql, docs, projects, bus })
  // What is asked of "the agent" in the app while the server has no model waits here for an agent outside it.
  const requests = createRequests({ sql, bus })
  const github = createGithub(sql, config, githubFetch ?? lookup)
  const services = { sql, github, docs, projects, builds, comments, proposals, ontology, insights, library, bus, requests, agentPolicy: config.agentPolicy }
  const mcp = createMcp(services)
  const agent = await createAgent({ config, sql, services, bus, mcp, quota })
  // Filled in below, once the socket server exists.
  const sockets = { recheck() {} }
  const app = createApp({ config, ai, github, sql, auth, docs, blobs, projects, builds, snippets, comments, proposals, ontology, library, subscriptions, insights, agent, requests, mcp, quota, plugins, bus, sockets })

  const server = http.createServer(app)
  const realtime = attachRealtime({ server, config, sql, auth, docs, bus, sockets, cleanVisitors })

  if (listen) await new Promise(resolve => server.listen(config.port, config.host, resolve))
  let syncing=false
  function syncArxiv() {
    if (!mirror || syncing) return
    if (config.arxivSync!=='on' && !sql.get(`SELECT 1 FROM subscriptions s JOIN users u ON u.id=s.owner
      JOIN json_each(s.config,'$.sources') source WHERE s.next_run IS NOT NULL AND u.disabled=0 AND source.value='arxiv' LIMIT 1`)) return
    syncing=true
    mirror.sync(4).then(results=>{
      const error=results.at(-1)?.error
      if (error && error!=='stopped') console.warn('[arxiv-sync]',error)
    }).catch(()=>console.warn('[arxiv-sync] index unavailable')).finally(()=>{syncing=false})
  }
  const scanTimer = setInterval(() => {
    try { subscriptions.tick() } catch (error) { console.warn('[subscriptions]', error.message) }
    try { syncArxiv() } catch { console.warn('[arxiv-sync] scheduler unavailable') }
    try { app.locals.tickReviews?.() } catch (error) { console.warn('[review-resume]', error.code ?? 'failed') }
  }, 15000)
  scanTimer.unref()
  const address = server.address()
  if (address && typeof address === 'object' && config.port === 0) config.port = address.port

  async function close() {
    realtime.stopAccepting()
    clearInterval(collector)
    clearInterval(scanTimer)
    await Promise.all([subscriptions.close(),mirror?.close()])
    await realtime.close()
    builds.close()
    await agent.close()
    docs.destroy()
    const closed = new Promise(resolve => server.close(resolve))
    server.closeAllConnections?.()
    await closed
    requests.dispose()
    sql.close()
  }

  return { server, app, config, sql, docs, blobs, projects, builds, comments, proposals, ontology, insights, services, agent, requests, mcp, bus, auth, quota, close }
}
