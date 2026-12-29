// 桌面端的临时写作会话。新增 SDK 工具不能自动扩大这里的授权范围。
export const installedClients = { codex:'Codex', claude:'Claude Code', gemini:'Gemini CLI', qwen:'Qwen Code', kimi:'Kimi Code' }
export const apiClients = {
  deepseek:'DeepSeek', 'qwen-api':'Qwen', 'kimi-api':'Kimi', doubao:'Doubao',
  glm:'GLM', minimax:'MiniMax', hunyuan:'Hunyuan',
}
export const writingClients = { ...installedClients, ...apiClients }
export const defaultAssistants = ['', 'codex', 'claude', 'gemini']

// 空字符串代表项目助手。清除未知项和重复项，防止旧版本偏好指向不可用的助手。
export function sidebarAssistants(value, supported=Object.keys(writingClients)) {
  const allowed = new Set(['', ...supported.filter(name=>Object.hasOwn(writingClients,name))])
  const items = Array.isArray(value) ? [...new Set(value.filter(item=>allowed.has(item)))] : []
  return items.length ? items : defaultAssistants.filter(name=>allowed.has(name))
}

export function moveAssistant(items, from, to) {
  if (from===to || !Number.isInteger(from) || !Number.isInteger(to) || Math.min(from,to)<0 || Math.max(from,to)>=items.length) return items
  const next = items.slice()
  next.splice(to,0,...next.splice(from,1))
  return next
}
export const writingTools = new Set([
  'guide', 'project_overview', 'get_user_context', 'read_file', 'search_project',
  'get_diff', 'list_proposals', 'list_comments', 'list_versions', 'diagnose_compile',
  'ontology_overview', 'ontology_context', 'ontology_search',
  'propose_edit', 'create_file',
])
