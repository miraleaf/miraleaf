import { constants } from 'node:fs'
import { mkdtemp, open, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { importArchive, maxUpload } from '../lib/archive.mjs'
import { contentHash, engine, maxProjectBytes, title, uuid } from '../lib/model.mjs'
import { createLocalCompiler, isMainPath, isProjectPath } from '../desktop/compiler.mjs'

const confirm = z.literal(true).describe('Only after the user authorizes the action and its scope.')
const role = z.enum(['viewer', 'editor'])
const email = z.email().max(254)
const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const filename = z.string().max(255).regex(/^[^.\/\\:\x00-\x1f][^\/\\:\x00-\x1f]*\.zip$/i)
const tex = z.string().max(240).refine(isMainPath)

function tool(name, description, fields, run, destructive = false) {
  const schema = z.strictObject(fields)
  const { $schema, ...inputSchema } = z.toJSONSchema(schema)
  // 同一个进程内，避免重试并发创建两个项目或发两封邮件。
  let busy = false
  return {
    name, description, inputSchema,
    annotations: { readOnlyHint: !fields.confirm, destructiveHint: destructive },
    async run(_, input) {
      const args = schema.parse(input)
      if (busy) throw Error('Request already in progress')
      busy = true
      try { return await run(args) } finally { busy = false }
    },
  }
}

async function binary(client, route, method = 'GET', body, type) {
  const response = await client.fetch(client.url + route, {
    method, redirect: 'error', body, headers: { ...client.headers, ...(type ? { 'content-type': type } : {}) },
  })
  if (!response.ok) {
    const detail = await response.json().catch(() => null)
    throw Error(detail?.error ?? 'HTTP ' + response.status)
  }
  return method === 'GET' ? Buffer.from(await response.arrayBuffer()) : response.json()
}

// 仅能选取操作人指定目录下的普通 ZIP，拒绝符号链接和多项目归档。
async function inspect(dir, file) {
  const handle = await open(path.join(await realpath(dir), file), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || !stat.size || stat.size > maxUpload) throw Error('Expected a regular ZIP of at most 80 MiB')
    const bytes = await handle.readFile()
    if (bytes.length !== stat.size) throw Error('ZIP changed during read')
    const { projects, skipped } = await importArchive(bytes)
    if (projects.length !== 1 || skipped.length) throw Error('Expected one project with no skipped sources. Projects: ' + projects.length + ', skipped: ' + skipped.slice(0, 10).join(', '))
    const [{ main, files }] = projects
    const hashes = new Map(files.map(f => [f.path, contentHash(f.type === 'text' ? f.text : f.data)]))
    return { bytes, hashes, summary: { file, sha256: contentHash(bytes), main, files: hashes.size, skipped: 0 } }
  } finally { await handle.close() }
}

function importTools(client, dir) {
  const account = async () => (await client.request('GET', '/api/me')).user
  return [
    tool('project_import_preview', 'Check a single ZIP in the configured directory and the signed-in account. No upload.', { file: filename }, async ({ file }) => {
      const { summary } = await inspect(dir, file)
      return { ...summary, email: (await account()).email, server: client.url }
    }),
    tool('project_import_zip', 'Import the reviewed ZIP into the exact account. Reuse an identical project with the same title. Never overwrite.', {
      file: filename, name: title, expected_email: email, sha256, confirm,
    }, async input => {
      const user = await account()
      if (user.email.toLowerCase() !== input.expected_email.toLowerCase()) throw Error('Account mismatch')
      const { bytes, hashes, summary } = await inspect(dir, input.file)
      if (summary.sha256 !== input.sha256) throw Error('ZIP hash mismatch')
      const existing = (await client.projects()).filter(p => p.role === 'owner' && p.name === input.name)
      if (existing.length > 1) throw Error('Multiple owned projects with this title. Choose a unique title.')
      let projectId = existing[0]?.id
      if (!projectId) {
        const result = await binary(client, '/api/projects/import?name=' + encodeURIComponent(input.name), 'POST', bytes, 'application/zip')
        projectId = result.id
        if (result.projects?.length !== 1 || result.skippedCount !== 0 || result.refused?.length) {
          throw Error('Inspect server import before retrying: ' + projectId)
        }
      }
      const route = '/api/projects/' + uuid.parse(projectId)
      const p = await client.request('GET', route)
      const m = await client.request('GET', route + '/manifest')
      if (p.role !== 'owner' || !p.members.some(member => member.id === user.id && member.role === 'owner') ||
        p.name !== input.name || m.main !== summary.main || m.files.length !== hashes.size ||
        !m.files.every(f => hashes.get(f.path) === f.hash)) {
        throw Error('Project does not match the ZIP or owner. No overwrite. Inspect ' + projectId)
      }
      return { ...summary, projectId, name: p.name, role: p.role, engine: m.engine, fingerprint: m.fingerprint,
        reused: Boolean(existing.length), url: client.url + '/project/' + projectId }
    }),
  ]
}

async function compile(client, route, { supplement, share, fingerprint }) {
  const manifest = () => client.request('GET', route + '/manifest')
  const m = await manifest()
  if (m.fingerprint !== fingerprint) throw Error('Source changed. Review the project again.')
  if (share && !m.sharePdf) throw Error('PDF sharing is off')
  if (supplement && !m.files.some(f => f.path === supplement && f.type === 'text')) throw Error('Supplement missing')
  if (m.files.some(f => !isProjectPath(f.path)) || m.files.reduce((n, f) => n + f.size, 0) > maxProjectBytes) throw Error('Invalid manifest')
  const contents = Object.create(null)
  for (const f of m.files) {
    const data = await binary(client, route + '/files/' + uuid.parse(f.id) + '/raw')
    if (data.length !== f.size || contentHash(data) !== f.hash) throw Error('File changed: ' + f.path)
    contents[f.path] = data
  }
  const root = await mkdtemp(path.join(tmpdir(), 'miraleaf-build-'))
  try {
    // 不向 TeX 子进程传递访问令牌，沿用桌面版的路径与编译限制。
    const env = { HOME: root, PATH: process.env.PATH, LANG: 'en_US.UTF-8', ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}) }
    const compiler = createLocalCompiler({ root, toolchain: () => ({ env, latexmk: true }) })
    await compiler.apply('source', m, contents)
    const build = async main => {
      const { status, durationMs, pages, issues } = await compiler.compile('source', { main, engine: m.engine })
      return { main, status, durationMs, pages, issues: issues.map(i => ({ ...i, file: Object.hasOwn(contents, i.file) ? i.file : null })) }
    }
    const primary = await build(m.main)
    const pdf = primary.status === 'success' ? await readFile(compiler.pdfPath('source')) : null
    // 补充材料可能依赖主文的 .aux。保留主文 PDF，避免第二次编译覆盖共享预览。
    const extra = pdf && supplement ? await build(supplement) : null
    if ((await manifest()).fingerprint !== fingerprint) throw Error('Source changed during compilation. No report or upload.')
    const { main, ...report } = primary
    await client.request('POST', route + '/builds', { ...report, issues: report.issues.slice(0, 500), fingerprint })
    const summary = b => ({ ...b, issueCount: b.issues.length, issues: b.issues.filter(i => i.level === 'error').slice(0, 10) })
    const result = { primary: summary(primary), supplement: extra && summary(extra), fingerprint, shared: false }
    if (share && pdf && (!extra || extra.status === 'success')) {
      const query = new URLSearchParams({ fingerprint })
      if (primary.pages) query.set('pages', primary.pages)
      await binary(client, route + '/pdf?' + query, 'PUT', pdf, 'application/pdf')
      const downloaded = await binary(client, route + '/pdf')
      const checked = await manifest()
      if (contentHash(downloaded) !== contentHash(pdf) || !checked.pdfCurrent || checked.fingerprint !== fingerprint) throw Error('Shared PDF verification failed')
      result.shared = true
      result.pdfSha256 = contentHash(pdf)
    }
    return result
  } finally { await rm(root, { recursive: true, force: true }) }
}

export async function projectTools(client, env = process.env) {
  const who = await client.whoami()
  if (who.projectId && client.defaultProject && who.projectId !== client.defaultProject) throw Error('Token is bound to another project')
  const project = who.projectId || client.defaultProject
  const localTools = []
  if (who.scope !== 'full') return { project, localTools }
  if (!project) {
    if (env.MIRALEAF_PROJECT_IMPORT_DIR) localTools.push(...importTools(client, env.MIRALEAF_PROJECT_IMPORT_DIR))
    return { project, localTools }
  }
  const route = '/api/projects/' + uuid.parse(project)
  const get = (suffix = '') => client.request('GET', route + suffix)
  const origin = await get()
  const owner = origin.role === 'owner'
  localTools.push(tool('project_collaborators', 'Check current members, roles, source fingerprint and shared PDF. Only owners see open invitations.', {}, async () => {
    const p = await get()
    const { fingerprint, pdfCurrent } = await get('/manifest')
    const invites = p.role === 'owner' ? await get('/invites') : undefined
    return { projectId: p.id, role: p.role, main: p.main, engine: p.engine, sharePdf: p.sharePdf, fingerprint, pdfCurrent, members: p.members, invites }
  }))
  if (owner || origin.role === 'editor') {
    localTools.push(tool('project_save_version', 'Save a named source snapshot. Reusing a label is refused.', {
      label: z.string().trim().min(1).max(120), confirm,
    }, async ({ label }) => {
      if ((await get('/versions')).some(v => v.label === label)) throw Error('Version label already exists')
      const { id } = await client.request('POST', route + '/versions', { label })
      const version = (await get('/versions')).find(v => v.id === id && v.label === label)
      if (!version) throw Error('Cannot verify saved version')
      return version
    }))
    if (env.MIRALEAF_LOCAL_COMPILE === '1') localTools.push(tool('project_compile_local',
      'Compile the reviewed source with local latexmk, report the main build and optionally share its PDF with members. Read fingerprint from project_collaborators.',
      { fingerprint: sha256, supplement: tex.optional(), share: z.boolean().default(false), confirm }, args => compile(client, route, args), true))
  }
  if (owner) {
    localTools.push(tool('project_settings', 'Change the main file, engine, or enable member PDF sharing.', {
      main: tex.optional(), engine: engine.optional(), enable_pdf_sharing: z.literal(true).optional(), confirm,
    }, async ({ main, engine, enable_pdf_sharing }) => {
      if (!main && !engine && !enable_pdf_sharing) throw Error('No change requested')
      await client.request('PATCH', route, { main, engine, sharePdf: enable_pdf_sharing })
      const p = await get()
      return { main: p.main, engine: p.engine, sharePdf: p.sharePdf }
    }, true))
    localTools.push(tool('project_invite_email', 'Email one approved recipient a single-use invitation. They may join from another account. Resend invalidates their earlier invitation. Verify membership separately.', {
      email, role, language: z.enum(['en', 'zh']).default('en'), days: z.int().min(1).max(30).default(7), resend: z.boolean().default(false), confirm,
    }, async ({ confirm, resend, ...body }) => {
      if (!resend && (await get('/invites')).some(i => i.email === body.email.toLowerCase())) throw Error('Invitation already exists')
      return client.request('POST', route + '/invites', body)
    }, true))
    localTools.push(tool('project_set_member_role', 'Set an existing non-owner member role and verify it by user ID and email.', {
      user_id: uuid, expected_email: email, role, confirm,
    }, async ({ user_id, expected_email, role }) => {
      const member = async () => (await get()).members.find(m => m.id === user_id && m.email.toLowerCase() === expected_email.toLowerCase())
      const current = await member()
      if (!current || current.role === 'owner') throw Error('Expected non-owner member not found')
      await client.request('PATCH', route + '/members/' + user_id, { role })
      const updated = await member()
      if (updated?.role !== role) throw Error('Role change not verified')
      return updated
    }, true))
    localTools.push(tool('project_revoke_invite', 'Revoke one active invitation. Does not remove accepted members.', {
      invite_id: uuid, confirm,
    }, async ({ invite_id }) => {
      if (!(await get('/invites')).some(i => i.id === invite_id)) throw Error('Invitation not found')
      await client.request('DELETE', route + '/invites/' + invite_id)
      return { revoked: !(await get('/invites')).some(i => i.id === invite_id) }
    }, true))
  }
  return { project, localTools }
}
