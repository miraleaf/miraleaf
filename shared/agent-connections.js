// 客户端自报的名称只供展示与提示。授权、撤销和任务归属始终按服务端 ID 校验。
export function agentFamily(name) {
  const value=String(name ?? '').trim().toLowerCase()
  if (/^(?:openai[ _-]+)?codex(?:$|[ ._/-])/.test(value)) return 'codex'
  if (/^(?:anthropic[ _-]+)?claude(?:$|[ ._/-])/.test(value)) return 'claude'
  if (/^(?:google[ _-]+)?gemini(?:$|[ ._/-])/.test(value)) return 'gemini'
  return 'mcp'
}

export function groupConnections(tokens, listeners=new Set()) {
  const groups=new Map()
  for (const token of tokens) {
    const family=token.family || agentFamily(token.name)
    const key=JSON.stringify([token.projectId, token.scope, family, family==='mcp' ? token.name : ''])
    if (!groups.has(key)) groups.set(key,{key,family,items:[]})
    groups.get(key).items.push(token)
  }
  const rank=t=>Number(!!t.projectId)*8+Number(listeners.has(t.id))*4+Number(!!t.verifiedAt)*2+Number(!!t.lastUsed)
  const compare=(a,b)=>rank(b)-rank(a) || (b.lastUsed||'').localeCompare(a.lastUsed||'') || b.created.localeCompare(a.created)
  for (const group of groups.values()) group.items.sort(compare)
  return [...groups.values()].sort((a,b)=>compare(a.items[0],b.items[0]))
}
