import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

/**
 * What a deployment adds to the server without changing it: every module in
 * lib/plugins/ (the folder is empty or absent in a plain install). The browser
 * side has the same in web/src/plugins/ (web/src/plugins.js).
 *
 * A plugin module may export any of:
 *   enabled(env)            opt into this server before configuration, migrations and routes (CLI discovery is separate)
 *   configure(config, env)   settings of its own, read from the environment, set on `config`
 *   migrate(db)              tables and columns of its own (a node:sqlite database), after the schema
 *   createQuota(config, sql) a usage policy in place of lib/quota.mjs (the first plugin that has one wins),
 *                            with the same functions — `forProject(user, projectId)` among them
 *   createReviewService(ctx) optional review modes with options(user, projectId) and prepare(user, round, request)
 *   routes(app, context)     routes mounted before the API's own middleware; `context` holds the
 *                            services and the helpers of lib/app.mjs (see `pluginContext` there)
 *   adminUsers(rows, sql)    the rows of the admin's user list, with fields of its own added
 *   commands                 { name: async argv => … } for the command line (bin/miraleaf.mjs)
 */
export async function loadPlugins(dir = path.join(here, 'plugins'), env) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => name.endsWith('.mjs')).sort() : []
  const modules = []
  for (const file of files) {
    const plugin = await import(pathToFileURL(path.join(dir, file)).href)
    if (env && plugin.enabled && !plugin.enabled(env)) continue
    modules.push({ name: file.slice(0, -4), ...plugin })
  }
  const having = name => modules.filter(module => typeof module[name] === 'function')
  return {
    names: modules.map(module => module.name),
    configure: (config, env) => { for (const module of having('configure')) module.configure(config, env) },
    migrate: db => { for (const module of having('migrate')) module.migrate(db) },
    createQuota: (config, sql) => having('createQuota')[0]?.createQuota(config, sql) ?? null,
    createReviewService: context => having('createReviewService')[0]?.createReviewService(context),
    routes: (app, context) => { for (const module of having('routes')) module.routes(app, context) },
    adminUsers: (rows, sql) => having('adminUsers').reduce((value, module) => module.adminUsers(value, sql), rows),
    commands: Object.assign({}, ...modules.map(module => module.commands ?? {})),
  }
}

/** For code that runs without plugins (tests that build a store or an app by hand). */
export const noPlugins = {
  names: [], configure() {}, migrate() {}, createQuota: () => null, routes() {}, adminUsers: rows => rows, commands: {},
}
