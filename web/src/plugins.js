/**
 * What a deployment adds to the app without changing it: the modules in
 * web/src/plugins/ (none in a plain install; the server side is lib/plugins.mjs).
 * A plugin exports pieces by name, and the page that has a place for one asks
 * for it with `slot(name)`:
 *
 *   ProjectListTools({ me, projects })          additional tools on the project list
 *   ReviewActions({ options, start, running, venue, rounds })  optional ways to start a review
 *   AccountPlan({ account, reload })              the plan card of the Account page, in place of the usage card
 *   AdminOverview()                            an extra section for administrators
 *   AdminDirectory({ me, onToggle })           replaces the user list and supplies the adminDirectory label
 *   AdminUserPlan({ user, reload })               a cell of the admin's user list
 *   extractionLimit({ item, extraction, t })      a note beside "Read with AI" in the library, or
 *                                                 { blocked: element } to show instead of the button
 *   ProjectAiFunding({ project, me })             in the share dialog: who pays for the project's AI
 *   AgentFunding({ projectId, busy })             in the agent panel's head, beside the model
 *   SignupFields({ config })                      more fields at the foot of the sign-up form
 *   afterSignUp({ config, invite })               called once an account is made from the sign-up form
 *
 * The server enables matching browser modules by basename. Load their code
 * and strings before rendering pages, so inactive modules have no side effects.
 */
import { dictionaries } from './i18n.js'

const components = import.meta.env.SSR ? {} : import.meta.glob('./plugins/*.jsx')
const messages = import.meta.env.SSR ? {} : import.meta.glob('./plugins/*.strings.js', { import: 'default' })
let modules = []

export async function loadPlugins(config) {
  const active = new Set(config.plugins ?? [])
  const names = Object.keys(components).map(path => path.slice('./plugins/'.length, -4)).filter(name => active.has(name))
  modules = await Promise.all(names.map(async name => {
    const [module, strings] = await Promise.all([components[`./plugins/${name}.jsx`](), messages[`./plugins/${name}.strings.js`]?.()])
    for (const [lang, entries] of Object.entries(strings ?? {})) {
      if (dictionaries[lang]) Object.assign(dictionaries[lang], entries)
    }
    return module
  }))
  return config
}

export const slot = name => modules.map(module => module[name]).find(Boolean) ?? null
