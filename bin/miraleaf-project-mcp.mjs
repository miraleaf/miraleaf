#!/usr/bin/env node
// 与单文件 SDK 共用 stdio 转发层，项目工具只在本地启用。
import { Miraleaf, serveMcp } from '../sdk/miraleaf.mjs'
import { projectTools } from '../sdk/project-tools.mjs'

try {
  const client = new Miraleaf()
  const { project, localTools } = await projectTools(client)
  await serveMcp(client, project, { localTools })
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
