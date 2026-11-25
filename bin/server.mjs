#!/usr/bin/env node
import { loadDotEnv, readConfig } from '../lib/config.mjs'
import { startServer } from '../lib/server.mjs'

loadDotEnv()
const config = readConfig()
const instance = await startServer(config)
const ai = instance.agent.status()
console.log(`Miraleaf ${config.mode} listening on ${config.publicUrl} (port ${config.port})`)
console.log(`  data: ${config.dataDir} · LaTeX: desktop app · AI: ${ai.backend}${ai.ready ? ` (${ai.model})` : ` — ${ai.reason}`}`)

let stopping = false
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    if (stopping) return
    stopping = true
    console.log('Shutting down…')
    await instance.close().catch(error => console.error(error))
    process.exit(0)
  })
}
