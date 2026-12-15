import test from 'node:test'
import assert from 'node:assert/strict'
import { schemasFor } from '../lib/agent/external.mjs'

// Compare all validation constraints, including nested objects and array items.
// Only help text may differ between the compact SDK and MCP representations.
function withoutHelp(schema) {
  return JSON.parse(JSON.stringify(schema, (key, value) => key === 'description' ? undefined : value))
}

function checkFields(schema, path) {
  for (const [key, field] of Object.entries(schema.properties ?? {})) {
    const name = path + '.' + key
    assert.ok(field.description?.trim(), name)
    checkFields(field.items ?? field, name)
  }
}

test('MCP documents the inputs for each scope without changing tool access or validation', () => {
  for (const caller of [
    { projectId: null, scope: 'agent' },
    { projectId: 'sample', role: 'viewer', scope: 'agent', bound: true },
    { projectId: 'sample', role: 'editor', scope: 'agent', bound: true },
    { projectId: 'sample', role: 'owner', scope: 'full' },
  ]) {
    const original = schemasFor(caller)
    const tools = schemasFor(caller, { mcp: true })
    assert.deepEqual(tools.map(t => t.name), original.map(t => t.name))
    for (const [index, tool] of tools.entries()) {
      assert.ok(tool.title?.trim() && tool.description?.trim(), tool.name)
      assert.equal(typeof tool.annotations.readOnlyHint, 'boolean', tool.name)
      assert.equal(typeof tool.annotations.destructiveHint, 'boolean', tool.name)
      checkFields(tool.inputSchema, tool.name)
      assert.deepEqual(withoutHelp(tool.inputSchema), withoutHelp(original[index].inputSchema), tool.name)
    }
    assert.deepEqual(schemasFor(caller), original)
  }
})

test('MCP distinguishes reads from proposals and changes to saved data', () => {
  const tools = schemasFor({ projectId: 'sample', role: 'editor', scope: 'agent' }, { mcp: true })
  const hints = name => tools.find(t => t.name === name).annotations
  assert.equal(hints('read_file').readOnlyHint, true)
  assert.equal(hints('propose_edit').readOnlyHint, false)
  assert.equal(hints('add_comment').destructiveHint, false)
  assert.equal(hints('library_update').destructiveHint, true)
  assert.ok(!tools.some(t => t.name === 'accept_proposal'))
})
