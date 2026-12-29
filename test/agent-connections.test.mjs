import test from 'node:test'
import assert from 'node:assert/strict'
import { groupConnections } from '../shared/agent-connections.js'

test('同助手按作用域和项目合并，保留每份授权和监听状态',()=>{
  const tokens=['Codex','codex_cli_rs','OpenAI Codex','Claude Code','Gemini CLI','other','unknown'].map((name,i)=>
    ({id:String(i),name,created:String(i),scope:'agent',projectId:'lab'}))
  tokens.push({...tokens[0],id:'wide',projectId:null},{...tokens[0],id:'different',projectId:'other'})
  const groups=groupConnections(tokens,new Set(['1']))
  assert.equal(groups.length,7)
  assert.deepEqual(groups[0].items.map(t=>t.id),['1','2','0'])
})
