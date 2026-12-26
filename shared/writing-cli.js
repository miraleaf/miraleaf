// 桌面端的临时写作会话。新增 SDK 工具不能自动扩大这里的授权范围。
export const writingClients = { codex: 'Codex', claude: 'Claude Code', gemini: 'Gemini CLI' }
export const writingTools = new Set([
  'guide', 'project_overview', 'get_user_context', 'read_file', 'search_project',
  'get_diff', 'list_proposals', 'list_comments', 'list_versions', 'diagnose_compile',
  'ontology_overview', 'ontology_context', 'ontology_search',
  'propose_edit', 'create_file',
])
