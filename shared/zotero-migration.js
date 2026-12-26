// 按内容排序对象键，跨 SQLite、JSON 和 MCP 比对时保留数组原本的顺序。
export function canonicalZoteroJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalZoteroJson).join(',') + ']'
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).filter(key => value[key] !== undefined).sort()
      .map(key => JSON.stringify(key) + ':' + canonicalZoteroJson(value[key])).join(',') + '}'
  }
  return JSON.stringify(value)
}
