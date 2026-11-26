/**
 * What a deployment adds to the app without changing it: the modules in
 * web/src/plugins/ (none in a plain install; the server side is lib/plugins.mjs).
 * A plugin exports pieces by name, and the page that has a place for one asks
 * for it with `slot(name)`:
 *
 *   AccountPlan({ account, reload })              the plan card of the Account page, in place of the usage card
 *   AdminUserPlan({ user, reload })               a cell of the admin's user list
 *   extractionLimit({ item, extraction, t })      a note beside "Read with AI" in the library, or
 *                                                 { blocked: element } to show instead of the button
 *   ProjectAiFunding({ project, me })             in the share dialog: who pays for the project's AI
 *   AgentFunding({ projectId, busy })             in the agent panel's head, beside the model
 *   SignupFields({ config })                      more fields at the foot of the sign-up form
 *   afterSignUp({ config, invite })               called once an account is made from the sign-up form
 *
 * Its strings go in web/src/plugins/<name>.strings.js (merged by web/src/i18n/index.js).
 */
const modules = Object.values(import.meta.glob('./plugins/*.jsx', { eager: true }))

export const slot = name => modules.map(module => module[name]).find(Boolean) ?? null
