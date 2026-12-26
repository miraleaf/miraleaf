import assert from 'node:assert/strict'
import test from 'node:test'
import { createTexSetup } from '../desktop/tex-setup.mjs'

test('本机已有 TeX 直接编译，拒绝安装时不下载', async () => {
  let found = true
  const setup = createTexSetup({ detect: () => ({ found }), install: assert.fail })
  assert.equal(await setup.prepare(assert.fail, assert.fail), 'ready')
  found = false
  assert.equal(await setup.prepare(async () => false, assert.fail), 'cancelled')
  assert.equal(setup.busy, false)
  assert.equal(await setup.prepare(async () => { found = true; return true }, assert.fail), 'ready')
})

test('多个项目和设置窗口共用同一安装任务，后加入的窗口也能看到进度', async () => {
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  let downloads = 0
  const setup = createTexSetup({
    detect: () => ({ found: false }),
    async install(progress) {
      downloads++
      progress(0.25, '25 MB')
      progress(0.251, '25 MB')
      started.resolve()
      await resume.promise
      progress(1, 'extracting')
      progress(1, 'packages')
    },
  })
  const first = [], second = [], settings = []
  const one = setup.prepare(async () => true, step => first.push(step.message))
  await started.promise
  const two = setup.prepare(assert.fail, step => second.push(step.message))
  const three = setup.fromSettings(step => settings.push(step.message))
  const closed = setup.fromSettings(step => { if (step.message === 'extracting') throw new Error('window closed') })
  assert.equal(setup.busy, true)
  resume.resolve()
  assert.deepEqual(await Promise.all([one, two, three]), ['ready', 'ready', undefined])
  await closed
  assert.deepEqual(first, ['start', '25 MB', 'extracting', 'packages'])
  assert.deepEqual(second, first.slice(1))
  assert.deepEqual(settings, second)
  assert.equal(downloads, 1)
  assert.equal(setup.busy, false)
})

test('设置页开始的安装失败后，项目重试会再次请求用户确认', async () => {
  let attempts = 0
  const setup = createTexSetup({
    detect: () => ({ found: false }),
    async install() { if (++attempts === 1) throw new Error('offline') },
  })
  const task = setup.fromSettings(() => {})
  const waiting = setup.prepare(assert.fail, () => {})
  await Promise.all([assert.rejects(task, /offline/), assert.rejects(waiting, /offline/)])
  assert.equal(setup.busy, false)
  assert.equal(await setup.prepare(async () => false, assert.fail), 'cancelled')
  assert.equal(await setup.prepare(async () => true, () => {}), 'ready')
  assert.equal(attempts, 2)
})
