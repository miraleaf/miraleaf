import { nextRun } from '../shared/subscription-time.js'

const minute = 60000
const gaps = [2, 10, 30, 120, 360]
const transient = /^(timeout|network|unavailable|invalid_response|cooldown|HTTP (408|425|429|5\d\d))$/

// 只在整期未取得任何数据时重试。正常空结果、部分交付、模型及权限失败均不重跑。
function retryTime(summary, attempt, finished, regular) {
  const {sources} = summary
  if (!regular || attempt >= gaps.length || !summary.failed || summary.count || summary.matchFailed ||
      !sources?.length || !sources.every(s => !s.count && transient.test(s.error))) return null
  const wait = Math.max(gaps[attempt] * minute, ...sources.map(s => s.retryAfterMs || 0))
  return finished + wait < regular ? finished + wait : null
}

export function cancelRetry(sql, feed) {
  sql.run('DELETE FROM subscription_retries WHERE feed=?',feed)
}

function enqueue(sql, feed, original, regular, attempt) {
  sql.run(`INSERT INTO subscription_retries(feed,original,regular,attempt) VALUES(?,?,?,?)
    ON CONFLICT(feed) DO UPDATE SET original=excluded.original,regular=excluded.regular,attempt=excluded.attempt`,
  feed,original,regular,attempt)
}

// 由提交简报的同一事务调用，调用前已核对任务租约。手动补充与定时主刊互不影响。
export function scheduleAfterRun(sql, row, summary, started, finished) {
  const {config,scheduled,supplement} = summary
  if (supplement || (!scheduled && (summary.failed || summary.matchFailed || (row.retry && !summary.count)))) return row.next_run
  const regular = row.retry?.regular ?? nextRun(config,finished)
  const attempt = row.retry?.attempt ?? 0
  const retryAt = scheduled && retryTime(summary,attempt,finished,regular)
  if (retryAt) {
    enqueue(sql,row.id,row.retry?.original ?? started,regular,attempt+1)
    summary.retryAt = retryAt
    return retryAt
  }
  cancelRetry(sql,row.id)
  return regular
}

// 旧记录没有标记定时任务。仅接续最近一天、紧贴原计划、配置未变且未使用模型的
// 外部 arXiv 订阅。手动选文、已投递、下期已到或新版已经处理过的记录均不追溯。
export function recoverRecentScans(sql, now) {
  const rows = sql.all(`SELECT s.id,s.config,s.next_run,r.started,r.finished,r.summary
    FROM subscriptions s JOIN users u ON u.id=s.owner
    JOIN subscription_runs r ON r.id=(SELECT id FROM subscription_runs
      WHERE feed=s.id ORDER BY started DESC,rowid DESC LIMIT 1)
    WHERE u.disabled=0 AND s.next_run>? AND s.job IS NULL AND s.updated<=r.started
      AND r.started>=? AND r.finished<=? AND json_extract(r.summary,'$.failed')=1
      AND json_type(r.summary,'$.scheduled') IS NULL
      AND NOT EXISTS(SELECT 1 FROM subscription_retries WHERE feed=s.id)
      AND NOT EXISTS(SELECT 1 FROM subscription_articles WHERE run=r.id)`,now,now-1440*minute,now)
  for (const row of rows) {
    const config = JSON.parse(row.config)
    const summary = JSON.parse(row.summary)
    if (!config.enabled || !config.external || config.ai || config.semantic || config.sources?.length !== 1 ||
        config.sources[0] !== 'arxiv' || summary.curated || summary.supplement ||
        !summary.config?.external || summary.config.ai || summary.config.semantic || summary.config.query !== config.query ||
        nextRun(config,row.started-minute)>row.started || nextRun(config,row.finished)!==row.next_run) continue
    const due = retryTime(summary,0,row.finished,row.next_run)
    if (!due) continue
    enqueue(sql,row.id,row.started,row.next_run,1)
    sql.run('UPDATE subscriptions SET next_run=? WHERE id=?',Math.max(now,due),row.id)
  }
}
