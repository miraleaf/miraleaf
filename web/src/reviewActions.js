import { post } from './api.js'

// 仅在当前窗口收到服务端实际写入结果后提示验证，避免协作者的操作触发本机编译。
export function reviewed(projectId, change) {
  window.dispatchEvent(new CustomEvent('miraleaf:reviewed', { detail: { projectId, ...change } }))
}

export async function decideEdit(projectId, proposal, action, hunk, verify = false) {
  const result = await post(`/api/projects/${projectId}/proposals/${proposal.id}/${action}`, { hunk, updated: proposal.updated })
  if (action === 'accept' && proposal.source === 'agent') {
    const accepted = result.outcomes.filter(item => item.ok)
    const conflicts = result.outcomes.length - accepted.length
    const first = proposal.hunks[accepted[0]?.hunk]
    reviewed(projectId, { applied: accepted.length, conflicts, undo: result.undo,
      path: proposal.path, line: (first?.oldStart ?? 0) + 1, verify: verify && accepted.length > 0 && !conflicts })
  }
  return result
}

export function checks(proposal) {
  return Object.entries(proposal.checks?.groups ?? {}).filter(([, group]) => !group.ok)
}
