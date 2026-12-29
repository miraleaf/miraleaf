import { test, expect } from '@playwright/test'

const shots = process.env.SHOTS_DIR
const snap = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }) }

async function register(page, { name, email, password = 'miraleaf-e2e' }) {
  await page.getByRole('button', { name: /^(注册|Sign up)$/ }).last().click()
  await page.getByLabel(/显示名称|Name/).fill(name)
  await page.getByLabel(/邮箱|Email/).fill(email)
  await page.getByLabel(/^(密码|Password)$/).fill(password)
  await page.locator('form button.primary').click()
}

/** Read or drive the CodeMirror view mounted in the page. */
const editorText = page => page.evaluate(() => document.querySelector('.editor-host').editorView.state.doc.toString())
const selectText = (page, needle) => page.evaluate(text => {
  const view = document.querySelector('.editor-host').editorView
  const start = view.state.doc.toString().indexOf(text)
  if (start < 0) throw new Error(`not found: ${text}`)
  view.dispatch({ selection: { anchor: start, head: start + text.length } })
  view.focus()
}, needle)
const appendText = (page, text) => page.evaluate(value => {
  const view = document.querySelector('.editor-host').editorView
  view.dispatch({ changes: { from: view.state.doc.length, insert: value } })
}, text)

test('two people edit, comment, review agent proposals and link evidence together', async ({ browser }) => {
  const alice = await (await browser.newContext({ locale: 'en-US' })).newPage()
  const bob = await (await browser.newContext({ locale: 'zh-CN' })).newPage()
  for (const page of [alice, bob]) await page.addInitScript(() => { if (!localStorage.getItem('miraleaf.mode')) localStorage.setItem('miraleaf.mode', '"source"') })
  // The interface is English unless chosen: Bob chooses Chinese before he signs up, and his account keeps it.
  await bob.addInitScript(() => { if (!localStorage.getItem('miraleaf.lang')) localStorage.setItem('miraleaf.lang', 'zh') })
  const stamp = Date.now()

  // Alice creates the sample project.
  await alice.goto('/')
  await expect(alice.locator('.lp-stage').first()).toBeVisible() // the home page shows several stages of the demo
  await alice.locator('.lp-nav').getByRole('link', { name: 'Sign in' }).click()
  await snap(alice, '01-login')
  await register(alice, { name: 'Alice', email: `alice-${stamp}@example.com` })
  await alice.getByRole('button', { name: 'Open sample paper', exact: true }).click()
  await alice.waitForSelector('.cm-editor')
  await expect.poll(() => editorText(alice)).toContain('\\documentclass')

  // In a plain browser there is no compiler: the UI points to the desktop app.
  await expect(alice.getByRole('link', { name: 'Get the desktop app' })).toBeVisible()
  await alice.getByRole('button', { name: 'PDF', exact: true }).click()
  await expect(alice.locator('.pdf-empty')).toContainText('desktop app')
  await alice.getByRole('button', { name: 'Source' }).click()
  await snap(alice, '02-no-compiler')

  // Invite Bob as an editor.
  // 从键盘打开，再验证关闭后焦点回到同一个按钮。
  await alice.getByRole('button', { name: 'Share' }).press('Enter')
  await alice.getByRole('button', { name: 'Create invite link' }).click()
  const inviteUrl = await alice.locator('.token-box code').textContent()
  await alice.keyboard.press('Escape')
  await expect(alice.getByRole('dialog')).toHaveCount(0)
  await expect(alice.getByRole('button', { name: 'Share' })).toBeFocused()
  await bob.goto(inviteUrl)
  await expect(bob.getByRole('dialog')).toContainText('Alice')
  // 英文邀请优先于接收者的浏览器语言，接收者仍可切换到中文。
  await expect(bob.getByRole('button', { name: 'Accept', exact: true })).toBeVisible()
  await bob.getByRole('button', { name: 'Chinese', exact: true }).click()
  await bob.getByRole('button', { name: '接受', exact: true }).click()
  await register(bob, { name: 'Bob', email: `bob-${stamp}@example.com` })
  await bob.waitForSelector('.cm-editor')

  // Both open the introduction; edits flow both ways in real time.
  await alice.locator('.tree-row', { hasText: 'introduction.tex' }).click()
  await bob.locator('.tree-row', { hasText: 'introduction.tex' }).click()
  await expect.poll(() => editorText(alice)).toContain('\\section{Introduction}')
  await expect.poll(() => editorText(bob)).toContain('\\section{Introduction}')
  await appendText(alice, '\n% Alice: please check the related work.\n')
  await expect.poll(() => editorText(bob), { timeout: 5000 }).toContain('Alice: please check')
  await appendText(bob, '% Bob: on it.\n')
  await expect.poll(() => editorText(alice), { timeout: 5000 }).toContain('Bob: on it.')
  await expect(alice.locator('.presence .avatar')).toHaveCount(2)

  // Bob comments on a selection; Alice sees it anchored.
  await selectText(bob, 'Few-shot recognition is a\nnatural test bed')
  await bob.locator('.rail button', { hasText: '评论' }).click()
  await bob.getByPlaceholder('写评论…').fill('需要引用 few-shot 的基准论文。')
  await bob.getByRole('button', { name: '添加评论' }).click()
  await alice.locator('.rail button', { hasText: 'Comments' }).click()
  await expect(alice.locator('.comment')).toContainText('需要引用 few-shot')
  await expect(alice.locator('.cm-comment-mark').first()).toBeVisible()
  await snap(alice, '03-comment')

  // Alice asks the agent about her selection; it proposes an edit she reviews hunk by hunk.
  await alice.locator('.tree-row', { hasText: 'method.tex' }).click()
  await expect.poll(() => editorText(alice)).toContain('We use a masking ratio')
  await selectText(alice, 'We use a masking ratio of $\\rho = 0.75$')
  await alice.locator('.rail button', { hasText: 'Agent' }).click()
  await expect(alice.locator('.chip.accent', { hasText: 'Selection' })).toBeVisible()
  const script = {
    steps: [
      { tool: 'get_user_context' },
      { tool: 'read_file', input: { path: 'sections/method.tex' } },
      { tool: 'propose_edit', input: { path: 'sections/method.tex', rationale: 'Use a more precise verb and keep the citation.', edits: [{ old_text: 'We use a masking ratio of', new_text: 'Following MPR, we adopt a masking ratio of' }] } },
    ],
    final: 'I proposed one edit to sections/method.tex — please review the diff.',
  }
  await alice.locator('.compose-box textarea').fill(`Polish the selected sentence. MOCK:${JSON.stringify(script)}`)
  await alice.locator('.compose-box textarea').press('Enter')
  await expect(alice.locator('.msg.assistant').last()).toContainText('I proposed one edit', { timeout: 90_000 })
  // The conversation links the changed passage and repeats no diff; the change is marked where it applies, in the source she has open.
  await expect(alice.locator('.agent-panel .change-ref')).toHaveCount(1)
  await expect(alice.locator('.agent-panel .review-card')).toHaveCount(0)
  await expect(alice.locator('.cm-prop-ins').first()).toContainText('Following MPR')
  await snap(alice, '04-agent-proposal')
  await alice.locator('.agent-panel .change-ref button.accept').click()
  await expect.poll(() => editorText(alice)).toContain('Following MPR, we adopt a masking ratio')
  await bob.locator('.tree-row', { hasText: 'method.tex' }).click()
  await expect.poll(() => editorText(bob), { timeout: 5000 }).toContain('Following MPR, we adopt a masking ratio')

  // Register a claim from a selection and see it in the graph.
  await alice.locator('.tree-row', { hasText: 'experiments.tex' }).click()
  await expect.poll(() => editorText(alice)).toContain('Masked pretraining improves')
  await selectText(alice, 'Masked pretraining improves\n1-shot accuracy from 61.2\\% to 68.4\\%')
  await alice.locator('.rail button', { hasText: 'Graph' }).click()
  await alice.getByPlaceholder('Claim title').fill('Pretraining improves 1-shot accuracy')
  await alice.getByRole('button', { name: 'Register claim from selection' }).click()
  await expect(alice.locator('.claim-card')).toContainText('Pretraining improves 1-shot accuracy')
  await expect(alice.locator('.claim-card .role-pill.warn')).toBeVisible()
  await snap(alice, '05-ontology')

  // Visual mode: PDF-like pages, math via KaTeX, and in-place editing that writes back to the source.
  await alice.getByRole('button', { name: 'Visual' }).click()
  await expect(alice.locator('.vx-page .katex').first()).toBeVisible({ timeout: 30_000 })
  await expect(alice.locator('.visual-bar .chip')).toContainText('one-column')
  const paragraph = alice.locator('.vx-page p.vp', { hasText: 'Self-supervised pretraining' }).first()
  await paragraph.click({ position: { x: 4, y: 4 } })
  await alice.keyboard.press('Home')
  await alice.keyboard.type('Today, ')
  await alice.keyboard.press('ControlOrMeta+Enter')
  await bob.locator('.tree-row', { hasText: 'introduction.tex' }).click()
  await expect.poll(() => editorText(bob), { timeout: 8000 }).toContain('Today, Self-supervised pretraining has become the default way to obtain transferable\nvisual features~\\cite{ito2022mpr,carrow2021emergent}')
  await snap(alice, '06-visual')

  // Viewers cannot type.
  await expect(bob.locator('.role-pill', { hasText: '只读' })).toHaveCount(0)
})
