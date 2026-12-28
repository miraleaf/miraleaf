// npm run build && node test/desktop-session-smoke.mjs。仅使用临时服务器和独立桌面配置。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { _electron as electron } from 'playwright'
import { readConfig } from '../lib/config.mjs'
import { startServer } from '../lib/server.mjs'
import { client, waitFor } from './helpers.mjs'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'miraleaf-restart-'))
const config = readConfig({ HOST: '127.0.0.1', PORT: '0', MIRALEAF_DATA_DIR: path.join(root, 'server'), MIRALEAF_AI_BACKEND: 'off' })
const executablePath = createRequire(new URL('../desktop/package.json', import.meta.url))('electron')
let server, app
async function start(profile = 'usual') {
  const data = path.join(root, profile)
  await fs.mkdir(data, { recursive: true })
  app = await electron.launch({ executablePath, args: [path.resolve('desktop/main.mjs')],
    env: { ...process.env, MIRALEAF_SERVER: config.publicUrl, MIRALEAF_DESKTOP_DATA: data } })
  const page = await app.firstWindow()
  page.setDefaultTimeout(12000)
  return page
}
async function stop() {
  await app.close()
  app = null
}
try {
  server = await startServer(config)
  config.publicUrl = 'http://127.0.0.1:' + config.port
  const email = 'bay-session@example.test', password = crypto.randomUUID()
  const author = client(config.publicUrl)
  const user = await author.register(email, 'Bay', password)
  await author.post('/api/auth/logout', {})
  const page = await start()
  await page.locator('input[type=email]').fill(email)
  await page.locator('input[type=password]').fill(password)
  await page.locator('form button.primary').click()
  await page.locator('.dashboard').waitFor()
  const session = server.sql.get('SELECT expires, renew_until FROM sessions WHERE user_id=?', user.id)
  assert.equal(session.renew_until, 0)
  assert.ok(session.expires > Date.now() + 364 * 86400000)
  await stop()
  console.log('桌面端登录并正常退出应用')
  server.sql.run('UPDATE sessions SET expires=expires-? WHERE user_id=?', 100 * 86400000, user.id)
  await server.close()
  server = null
  const reopened = await start()
  // 让冷启动先遇到连接拒绝。Electron 在不同平台展示的错误页地址不同。
  await new Promise(resolve => setTimeout(resolve, 1250))
  assert.equal(app.windows().length, 1, '短暂启动失败时不要求重新配置')
  server = await startServer(config)
  await reopened.locator('.dashboard').waitFor()
  assert.equal(app.windows().length, 1, '网络短暂不可达时不弹出设置')
  await waitFor(() => server.sql.get('SELECT expires FROM sessions WHERE user_id=?', user.id).expires > session.expires)
  assert.equal(server.sql.get('SELECT count(*) n FROM sessions').n, 1)
  await stop()
  console.log('重启应用和服务后直接进入工作台，原会话已自动续期')
  await (await start('separate')).locator('input[type=email]').waitFor()
  await stop()
  console.log('独立配置不会继承原账号')
  const signedIn = await start()
  await signedIn.locator('.dashboard').waitFor()
  assert.equal(await signedIn.evaluate(async () => {
    const { csrf } = await (await fetch('/api/me')).json()
    return (await fetch('/api/auth/logout', { method: 'POST', headers: { 'x-csrf-token': csrf } })).status
  }), 200)
  await stop()
  await (await start()).locator('input[type=email]').waitFor()
  console.log('主动注销后再次启动停留在登录页')
} finally {
  await app?.close()
  await server?.close()
  await fs.rm(root, { recursive: true, force: true })
}
