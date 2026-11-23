/**
 * What each person may use. Nothing is limited here: the AI tokens a turn
 * spends are counted (weighted by cost, lib/agent/usage.mjs) and shown on the
 * Account page, and every check passes.
 *
 * A deployment that wants limits puts its own policy in place of this one from
 * a plugin (lib/plugins.mjs): an object with the same functions, whose checks
 * throw an HttpError with status 402 to refuse.
 */
export function createQuota(config, sql) {
  const pass = () => {}

  function recordAi(user, amount) {
    amount = Math.max(0, Math.ceil(amount))
    if (amount) sql.addUsage(user.id, 'ai_tokens', amount)
  }

  function summary(user) {
    return { mode: config.mode, label: config.mode === 'selfhost' ? 'Self-hosted' : config.siteName, limits: {}, usage: sql.usage(user.id) }
  }

  /**
   * Who pays for the AI a person uses in a project: an object with the three
   * calls above bound to it, which the agent and review rounds use. Here, the
   * person themself, without limits; a deployment's policy may have a project
   * paid for otherwise (say, by its owner up to an amount).
   */
  const forProject = user => ({ checkAi: pass, aiRemaining: () => Infinity, recordAi: amount => recordAi(user, amount) })

  return {
    checkAi: pass, recordAi, aiRemaining: () => Infinity, checkAiFor: pass, forProject,
    checkProjects: pass, checkCollaborators: pass, checkLibraryItems: pass, checkLibrarySharing: pass,
    // Features counted by subject (`extractions`: one per paper): unlimited, so nothing is recorded.
    feature: () => ({ limit: null, used: 0, subjects: [], trial: false }), checkFeature: pass, recordFeature: pass,
    summary,
  }
}
