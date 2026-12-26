import { HttpError } from './model.mjs'

/**
 * What each person may use. Registered accounts are unlimited here: the AI tokens a turn
 * spends are counted (weighted by cost, lib/agent/usage.mjs) and shown on the
 * Account page, and every check passes.
 *
 * A deployment that wants limits puts its own policy in place of this one from
 * a plugin (lib/plugins.mjs): an object with the same functions, whose checks
 * throw an HttpError with status 402 to refuse.
 */
export function createQuota(config, sql) {
  const pass = () => {}
  // 未验证的临时身份须有资源上限。自托管的正式账号仍然无限制。
  const visitorLimits = { projects: 10, libraryItems: 500 }
  function checkProjects(user, adding = 1) {
    if (user.visitor && sql.get('SELECT COUNT(*) AS n FROM projects WHERE owner=?', user.id).n + adding > visitorLimits.projects) {
      throw new HttpError(402, '访客最多创建 10 个项目，请登录保存 / visitors can create up to 10 projects, sign in to save', 'quota')
    }
  }
  function checkLibraryItems(owner, adding = 1) {
    if (!sql.get('SELECT 1 FROM visitors WHERE user_id=?', owner)) return
    const count = sql.get('SELECT COUNT(*) AS n FROM library_items i JOIN collections c ON c.id=i.collection_id WHERE c.owner=?', owner).n
    if (count + adding > visitorLimits.libraryItems) throw new HttpError(402, '访客最多收藏 500 条文献，请登录保存 / visitors can save up to 500 items, sign in to keep them', 'quota')
  }

  function recordAi(user, amount) {
    amount = Math.max(0, Math.ceil(amount))
    if (amount) sql.addUsage(user.id, 'ai_tokens', amount)
  }

  function summary(user) {
    return { mode: config.mode, label: config.mode === 'selfhost' ? 'Self-hosted' : config.siteName, limits: user.visitor ? visitorLimits : {}, usage: sql.usage(user.id) }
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
    checkProjects, checkCollaborators: pass, checkLibraryItems, checkLibrarySharing: pass,
    // Features counted by subject (`extractions`: one per paper): unlimited, so nothing is recorded.
    feature: () => ({ limit: null, used: 0, subjects: [], trial: false }), checkFeature: pass, recordFeature: pass,
    summary,
  }
}
