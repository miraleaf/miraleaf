// Boots a throwaway Miraleaf plus the scripted mock model for browser tests and demos.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startMockLlm } from '../test/mock-llm.mjs'
import { readConfig } from '../lib/config.mjs'
import { startServer } from '../lib/server.mjs'

const port = process.env.PORT || '3200'
const dataDir = process.env.MIRALEAF_DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-e2e-'))
const llm = await startMockLlm()
const config = readConfig({
  PORT: port, HOST: '127.0.0.1', MIRALEAF_DATA_DIR: dataDir, MIRALEAF_PUBLIC_URL: `http://127.0.0.1:${port}`,
  MIRALEAF_AI_BACKEND: process.env.MIRALEAF_AI_BACKEND || 'auto', DEEPSEEK_API_KEY: 'mock-key', DEEPSEEK_BASE_URL: llm.url,
})
const app = await startServer(config)
console.log(`e2e server ready on ${config.publicUrl} (AI ${app.agent.status().backend}, data ${dataDir}, mock model ${llm.url})`)
