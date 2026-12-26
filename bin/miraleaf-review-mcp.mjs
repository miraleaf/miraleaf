#!/usr/bin/env node
// 项目限定的审阅桥。旧站点也只提供查阅、批注、提案和请求队列。
import { Miraleaf, serveMcp } from '../sdk/miraleaf.mjs'

try {
  const client = new Miraleaf({ fetch: (url, options) => fetch(url, { ...options, redirect: 'error' }) })
  const who = await client.whoami()
  if (!who.projectId || who.scope !== 'agent' || (client.defaultProject && who.projectId !== client.defaultProject)) {
    throw Error('Use an agent grant bound to this project. No full or account-wide tokens.')
  }
  await serveMcp(client, who.projectId, { reviewOnly: true })
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
