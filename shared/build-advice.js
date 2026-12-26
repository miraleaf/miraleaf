// 只分析首条错误，后面的连锁报错常会误导。归类结果不含原文。
export function firstError(build) {
  return build?.status === 'success' ? undefined : build?.issues?.find(issue => issue.level === 'error')
}

export function buildProblem(build) {
  const text = firstError(build)?.message || ''
  if (/No TeX distribution found|(?:未|没有)找到 TeX 发行版|latexmk.*(?:ENOENT|not found)/i.test(text)) return 'missing_tex'
  // 桌面端按行提取日志，长字体名可能让 fontspec 的 “found” 换至下一行。
  if (/fontspec error:.*\bfont\b.*cannot(?: be)?\s*$/i.test(text)) return 'font'
  if (/(?:fontspec|font|字体).*(?:not (?:be )?found|unavailable|not loadable|找不到|未找到)|cannot find (?:the )?font/i.test(text)) return 'font'
  if (/undefined control sequence/i.test(text)) return 'command'
  if (/file ended while scanning|runaway argument|\\begin\b.*ended by|end occurred inside a group|missing \} inserted/i.test(text)) return 'unclosed'
  if (/missing \$ inserted|extra \}, or forgotten \$|bad math environment delimiter/i.test(text)) return 'math'
  if (/file .+\.(sty|cls).+not found/i.test(text)) return 'package'
  if (/package\s+.+\s+error:.*undefined/i.test(text)) return 'package_option'
  return 'other'
}

export function sameFirstError(a, b) {
  const left = firstError(a), right = firstError(b)
  return Boolean(left && right && left.file === right.file && left.line === right.line &&
    left.message.trim().replace(/\s+/g,' ') === right.message.trim().replace(/\s+/g,' '))
}
