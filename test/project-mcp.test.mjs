import { test } from 'node:test'
import { exerciseProjectMcp } from './project-mcp-flow.mjs'

test('project MCP imports once, checks scopes, mails two editors and verifies actual edits', t => exerciseProjectMcp(t))
