import { z } from 'zod'
import { HttpError, parse, requireValue, uuid } from '../model.mjs'
import { repositoryName } from '../github-client.mjs'

const page = z.coerce.number().int().positive().default(1)
const permissions = { agents: z.array(uuid).max(200), builtin: z.boolean() }
const name = z.string().trim().regex(repositoryName, '请填写 owner/repo / Enter owner/repo')
const appBinding = z.strictObject({ ...permissions, name, installation: z.number().int().positive(), repo_id: z.number().int().positive(), page })
const tokenBinding = z.strictObject({ ...permissions, name,
  token: z.string().trim().max(256).regex(/^github_pat_[a-zA-Z0-9_]+$/, '请使用 GitHub 细粒度令牌 / Use a fine-grained GitHub token.') })

function resultPage(req, res, zh, en) {
  const text = req.user.uiLanguage === 'zh' ? zh : en
  res.type('html').send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Miraleaf · GitHub</title><main style="margin:16vh auto;max-width:32rem;padding:24px;color:#3b3fa6;font:18px/1.6 system-ui"><b>Miraleaf · GitHub</b><p>' + text + '</p></main>')
}

export function mountGithub(app, { signedIn, project, config, sdkServices: { github } }) {
  const person = [signedIn, (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    requireValue(!req.token && !req.user.visitor && req.csrf, '请用本人账号在网页中操作 / Use a signed-in browser session.', 403)
    next()
  }]
  const editor = [...person, project('editor')]
  const root = '/api/projects/:projectId/github'
  const transport = () => requireValue(/^https:\/\//.test(config.publicUrl) || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(config.publicUrl),
    '请为 Miraleaf 配置 HTTPS 后再授权 / Configure an HTTPS public URL before connecting GitHub.', 403)
  app.get(root, editor, (req, res) => res.json(github.settings(req.user.id, req.project.id)))
  app.post(root + '/authorize', editor, (req, res) => {
    transport()
    res.json({ url: github.auth.start(req.user.id, req.project.id, req.csrf) })
  })
  app.get('/api/github/callback', person, async (req, res) => {
    res.set('Referrer-Policy', 'no-referrer')
    const { state, code } = parse(z.object({ state: z.string().max(100), code: z.string().max(512).optional() }), req.query)
    try {
      await github.auth.finish(req.user.id, req.csrf, state, code)
      res.redirect(303, '/api/github/connected')
    } catch (error) {
      if (!(error instanceof HttpError) || !req.accepts('html')) throw error
      res.status(error.status)
      if (error.status === 409) return resultPage(req, res, '请先在 Miraleaf 断开之前的 GitHub 账号，再切换账号。', 'Disconnect your previous GitHub account in Miraleaf before switching accounts.')
      resultPage(req, res, '未完成 GitHub 授权。请关闭此页，返回论文项目重新连接。', 'GitHub authorization was incomplete. Close this tab and reconnect from your paper.')
    }
  })
  app.get('/api/github/connected', person, (req, res) => {
    requireValue(github.auth.account(req.user.id), '请先连接 GitHub / Connect to GitHub first.', 403)
    resultPage(req, res, '已连接 GitHub。请关闭此页，返回论文项目选择仓库和 Agent。',
      'GitHub connected. Close this tab and return to your paper to select a repository and agents.')
  })
  app.get('/api/github/account', person, (req, res) => res.json(github.auth.account(req.user.id) ?? null))
  app.delete('/api/github/account', person, (req, res) => {
    github.auth.disconnect(req.user.id)
    res.json({ ok: true })
  })
  app.get(root + '/installations', editor, async (req, res) => {
    res.json(await github.installations(req.user.id, parse(page, req.query.page)))
  })
  app.get(root + '/repositories', editor, async (req, res) => {
    const query = parse(z.object({ installation: z.coerce.number().int().positive(), page }), req.query)
    res.json(await github.repositories(req.user.id, query.installation, query.page))
  })
  app.post(root + '/bindings', editor, async (req, res) => {
    transport()
    const input = parse(req.body?.token != null ? tokenBinding : appBinding, req.body)
    res.status(201).json({ id: await github.bind(req.user.id, req.project.id, input, req.csrf) })
  })
  app.patch(root + '/bindings/:id', editor, (req, res) => {
    github.permissions(req.user.id, req.project.id, req.params.id, parse(z.strictObject(permissions), req.body))
    res.json({ ok: true })
  })
  app.post(root + '/bindings/:id/verify', editor, async (req, res) => {
    res.json(await github.verify(req.user.id, req.project.id, req.params.id))
  })
  app.delete(root + '/bindings/:id', editor, (req, res) => {
    github.remove(req.user.id, req.project.id, req.params.id)
    res.json({ ok: true })
  })
}
