// 服务端的分页与批量标记采用同一上限。客户端显式传入排序，保留旧 API 的默认顺序。
export const inboxPageSize = 40
export const inboxSearchLimit = 160
export const inboxViews = ['all', 'unread', 'later', 'saved']
export const inboxSorts = ['daily', 'latest', 'score']
export const inboxDefaults = { view: 'all', sort: 'daily' }

export function inboxPath({ view, sort, timeZone, feed, query }) {
  const values = {
    sort: inboxSorts.includes(sort) ? sort : inboxDefaults.sort,
    timeZone: timeZone || 'UTC',
    view: inboxViews.includes(view) ? view : inboxDefaults.view,
    feed, q: query?.trim().slice(0, inboxSearchLimit).replace(/[\uD800-\uDBFF]$/, ''),
  }
  return '/api/subscriptions/inbox?' + Object.entries(values).filter(([,value]) => value)
    .map(([key,value]) => key + '=' + encodeURIComponent(value)).join('&')
}

// 撤销时只传上次服务端确认发生变化的 ID。
export function readBatches(ids, seen) {
  const rows = [...new Set(ids)]
  const bodies = []
  for (let i = 0; i < rows.length; i += inboxPageSize) bodies.push({ ids: rows.slice(i, i + inboxPageSize), seen })
  return bodies
}
