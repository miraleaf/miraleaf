import { Temporal } from '@js-temporal/polyfill'

// 旧订阅未记录时区，保存时的时间一律按北京时间解释。
export const legacyZone = 'Asia/Shanghai'
const eastern = 'America/New_York'
const local = (ms, zone) => Temporal.Instant.fromEpochMilliseconds(Math.trunc(ms)).toZonedDateTimeISO(zone)

export function validZone(zone) {
  if (typeof zone !== 'string' || zone.length > 80 || !/^(?:UTC|GMT|[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+)$/.test(zone)) return false
  try { local(0,zone); return true } catch { return false }
}

export function deviceZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return validZone(zone) ? zone : 'UTC'
}

export const stamp = (ms,zone) => local(ms,zone).toPlainDateTime().toString({smallestUnit:'minute'}).replace('T',' ')
export const localWeekday = (ms,zone) => local(ms,zone).dayOfWeek % 7

// 使用日历日期逐日计算，不能把“明天”当成固定 24 小时。
// 缺失的本地时间顺延一个时差，重复出现的时间只取第一次。
export function nextRun(config, ms) {
  if (!config.enabled) return null
  const zone = config.timeZone ?? legacyZone
  const today = local(ms,zone).toPlainDate()
  for (let days = 0; days <= 7; days++) {
    const date = today.add({days})
    if (config.weekday === -2 && date.dayOfWeek > 5) continue
    if (config.weekday >= 0 && config.weekday !== date.dayOfWeek % 7) continue
    const when = date.toPlainDateTime(config.time).toZonedDateTime(zone,{disambiguation:'compatible'})
    if (when.epochMilliseconds > ms) return when.epochMilliseconds
  }
  throw new RangeError('Unable to schedule subscription')
}

// 按 arXiv 的美东出版日历生成时间点，显示时再转换到读者时区。
const apiForDate = date => date.toZonedDateTime(eastern)
export function arxivSchedule(ms, previous = false) {
  let date = local(ms,eastern).toPlainDate()
  if (!previous) date = date.add({days:1})
  while (date.dayOfWeek > 5) date = date.add({days:previous ? -1 : 1})
  const announcement = date.subtract({days:1}).toPlainDateTime('20:00').toZonedDateTime(eastern)
  return {announcement:announcement.epochMilliseconds, api:apiForDate(date).epochMilliseconds}
}

// 用本地工作日对应的美东批次作比较。美洲西部可能前一晚已经更新。
export function beforeBatch(ms,zone) {
  const date = local(ms,zone).toPlainDate()
  return date.dayOfWeek <= 5 && ms < apiForDate(date).epochMilliseconds
}

export function suggestedTime(zone,ms) {
  // 同时考虑两个季节，尽量避开夏令时切换后提前于来源更新的情况。
  const today = local(ms,zone).toPlainDate()
  const times = [today,today.add({months:6})].map(date => {
    const ready = apiForDate(date).add({minutes:30}).withTimeZone(zone)
    return ready.toPlainDate().equals(date) ? ready.toPlainTime().toString({smallestUnit:'minute'}) : '09:30'
  })
  return ['09:30',...times].sort().at(-1)
}
