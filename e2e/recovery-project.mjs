import { expect } from '@playwright/test'
import { boot } from '../test/helpers.mjs'
import { startMockLlm } from '../test/mock-llm.mjs'

export async function withProject(page, language, work, backend = 'direct', env = {}) {
  const model = await startMockLlm()
  const app = await boot({
    ...env, MIRALEAF_SECURE_COOKIES: 'false', MIRALEAF_AI_BACKEND: backend,
    DEEPSEEK_API_KEY: 'mock', DEEPSEEK_BASE_URL: model.url,
  })
  try {
    const signup = await page.request.post(app.base + '/api/auth/register', {
      data: { name: 'Seagrass', email: 'lagoon@example.org', password: 'lagoon-plot-846', uiLanguage: language },
    })
    expect(signup.status()).toBe(201)
    const { user } = await signup.json()
    const project = app.projects.create(user, { name: 'Seagrass', files: [
      { path: 'main.tex', type: 'text', text: '\\documentclass{article}\n\\begin{document}Tidal flats\\end{document}' },
    ] })
    await work({ app, user, project, model, url: app.base + '/project/' + project })
  } finally {
    // 先关掉仍在请求预览的页面，再清理临时项目目录。
    await page.close()
    await app.stop()
    await model.close()
  }
}
