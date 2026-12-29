import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { readAgentPolicy } from './agent/security.mjs'

/**
 * All runtime configuration comes from the environment (optionally a `.env`
 * file in the working directory). Self-hosters normally only set
 * MIRALEAF_PUBLIC_URL and DEEPSEEK_API_KEY.
 */
/**
 * Settings were named SUPERLEAF_* before the project was renamed Miraleaf. An old
 * name still counts where the new one is not set, so existing .env files and
 * deployments keep working. Fills `env` in place and returns it.
 */
export function withLegacyNames(env) {
  for (const [name, value] of Object.entries(env)) {
    if (name.startsWith('SUPERLEAF_') && env[`MIRALEAF_${name.slice(10)}`] === undefined) env[`MIRALEAF_${name.slice(10)}`] = value
  }
  return env
}

export function loadDotEnv(file = path.resolve('.env')) {
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
      if (!match || match[1] in process.env) continue
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2')
    }
  }
  withLegacyNames(process.env)
}

const bool = (value, fallback) => value === undefined || value === '' ? fallback : /^(1|true|yes|on)$/i.test(value)
const number = (value, fallback) => value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : fallback
const int = (value, fallback) => Number.isFinite(Number.parseInt(value, 10)) ? Number.parseInt(value, 10) : fallback

export function readConfig(env = process.env) {
  withLegacyNames(env)
  const port = int(env.PORT, 3000)
  const publicUrl = (env.MIRALEAF_PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, '')
  const nodeMajor = Number(process.versions.node.split('.')[0])
  const nodeMinor = Number(process.versions.node.split('.')[1])
  const privacy = URL.parse(env.MIRALEAF_PRIVACY_URL ?? '')
  const config = {
    port,
    host: env.HOST || '0.0.0.0',
    publicUrl,
    // 已发布的旧服务地址仍可作为 OAuth issuer，其他 Host 不能影响发现信息。
    publicUrlAliases: (env.MIRALEAF_PUBLIC_URL_ALIASES ?? '').split(',')
      .map(entry => URL.parse(entry.trim()))
      .filter(url => url?.protocol === 'https:' && url.href === url.origin + '/')
      .map(url => url.origin),
    secureCookies: bool(env.MIRALEAF_SECURE_COOKIES, publicUrl.startsWith('https://')),
    trustProxy: bool(env.MIRALEAF_TRUST_PROXY, false),
    dataDir: path.resolve(env.MIRALEAF_DATA_DIR || 'data'),
    arxivSync: ['on','off','auto'].includes(env.MIRALEAF_ARXIV_SYNC) ? env.MIRALEAF_ARXIV_SYNC : 'auto',
    arxivDays: Math.max(1,Math.min(36500,int(env.MIRALEAF_ARXIV_HISTORY_DAYS,370))),
    // 'selfhost' unless a plugin (lib/plugins.mjs) runs the instance as something else.
    mode: 'selfhost',
    siteName: env.MIRALEAF_SITE_NAME || 'Miraleaf',
    // Where the people using this instance get its source code (the AGPL asks a modified instance to offer its own).
    sourceUrl: env.MIRALEAF_SOURCE_URL || 'https://github.com/miraleaf/miraleaf',
    // open: anyone can sign up; invite: only via project invite links; closed: admin creates users.
    registration: ['open', 'invite', 'closed'].includes(env.MIRALEAF_REGISTRATION) ? env.MIRALEAF_REGISTRATION : 'open',
    visitors: bool(env.MIRALEAF_VISITORS, true),
    // Sign-up codes, password recovery and email invitations are off without SMTP.
    mail: { url: env.MIRALEAF_SMTP_URL || '', from: env.MIRALEAF_MAIL_FROM || '' },
    // LaTeX is compiled by the desktop app on each user's machine; the web UI links here to get it.
    desktopDownloadUrl: env.MIRALEAF_DESKTOP_DOWNLOAD_URL || 'https://miraleaf.org/download/',
    // Where people find the project and each other. An empty value hides the link.
    links: {
      website: env.MIRALEAF_WEBSITE_URL ?? 'https://miraleaf.org/',
      discord: env.MIRALEAF_DISCORD_URL ?? 'https://discord.gg/v3PNeea8Uh',
      privacy: privacy?.protocol === 'https:' && !privacy.username && !privacy.password ? privacy.href : '',
    },
    // Directory discovery is opt-in and independent of the OAuth grant.
    publicMcpCatalog: bool(env.MIRALEAF_PUBLIC_MCP_CATALOG, false),
    // Agent plugins this server gives every agent, after the official one: plugin folders, or folders of them (lib/agent/playbooks.mjs).
    agentPlugins: (env.MIRALEAF_AGENT_PLUGINS ?? '').split(path.delimiter).map(entry => entry.trim()).filter(Boolean),
    agentPolicy: readAgentPolicy(env),
    // Fragment rendering for the browser-only Visual view (lib/snippets.mjs). auto: on when pdflatex is installed.
    snippets: {
      mode: ['auto', 'on', 'off'].includes(env.MIRALEAF_SNIPPETS) ? env.MIRALEAF_SNIPPETS : 'auto',
      perUser: int(env.MIRALEAF_SNIPPETS_PER_USER, 80),
      concurrency: int(env.MIRALEAF_SNIPPETS_CONCURRENCY, 2),
    },
    openreviewUrl: (env.MIRALEAF_OPENREVIEW_URL || '').replace(/\/+$/, ''),
    // Optional: books that Open Library and Crossref lack or hold only romanised (Chinese, Japanese, Korean) are looked up here too.
    googleBooksKey: env.GOOGLE_BOOKS_API_KEY || '',
    // The proxy the server's own lookups go through (lib/net.mjs), as the environment names it.
    proxy: Object.fromEntries(['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'NODE_USE_ENV_PROXY'].map(name => [name, env[name] || env[name.toLowerCase()] || '']).filter(([, value]) => value)),
    openreviewLogin: env.OPENREVIEW_USERNAME && env.OPENREVIEW_PASSWORD ? { id: env.OPENREVIEW_USERNAME, password: env.OPENREVIEW_PASSWORD } : null,
    ai: {
      // auto: DeepSeek Harness when installed on Node >= 24.9, otherwise the direct Messages loop.
      backend: ['dsh', 'direct', 'off', 'auto'].includes(env.MIRALEAF_AI_BACKEND) ? env.MIRALEAF_AI_BACKEND : 'auto',
      nodeSupportsDsh: nodeMajor > 24 || (nodeMajor === 24 && nodeMinor >= 9),
      apiKey: env.DEEPSEEK_API_KEY || '',
      baseUrl: (env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/anthropic').replace(/\/+$/, ''),
      model: env.MIRALEAF_AI_MODEL || 'deepseek-flash',
      pageImages: bool(env.MIRALEAF_AI_PAGE_IMAGES, false),
      maxTokens: int(env.MIRALEAF_AI_MAX_TOKENS, 16384),
      maxSessions: int(env.MIRALEAF_AI_MAX_SESSIONS, 8),
      // Of those, how many one person's turns may hold at once, so that nobody can take them all. 0: no cap — a
      // self-hosted instance has no limits; a deployment's plugin may set one.
      maxSessionsPerUser: Math.max(0, int(env.MIRALEAF_AI_MAX_SESSIONS_PER_USER, 0)),
      idleMinutes: int(env.MIRALEAF_AI_IDLE_MINUTES, 5),
      maxSteps: int(env.MIRALEAF_AI_MAX_STEPS, 24),
      dshBin: env.MIRALEAF_DSH_BIN || '',
      // Metering weights relative to one uncached input token (lib/agent/usage.mjs). The defaults are
      // deepseek-flash list prices: cache hit $0.006, cache miss $0.30, output $1.20 per million at peak.
      weights: { cached: number(env.MIRALEAF_AI_WEIGHT_CACHED, 0.02), output: number(env.MIRALEAF_AI_WEIGHT_OUTPUT, 4) },
    },
    admins: (env.MIRALEAF_ADMIN_EMAILS || '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean),
  }
  // Plugins read their own settings from the same environment (lib/plugins.mjs); kept out of JSON and logs.
  Object.defineProperty(config, 'env', { value: env })
  return config
}
