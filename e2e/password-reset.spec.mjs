import { test, expect } from '@playwright/test'
import { boot, client } from '../test/helpers.mjs'
import { startMockSmtp } from '../test/mock-smtp.mjs'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const field = (page, name) => page.getByLabel(name, { exact: true })

test('reset by email on a narrow screen, sign in, then change the password in Account', async ({ page }) => {
  const smtp = await startMockSmtp()
  const app = await boot({ MIRALEAF_SMTP_URL: smtp.url, MIRALEAF_REGISTRATION: 'closed' })
  try {
    const email = 'alpine@example.test'
    const password = 'silver fir woodland'
    await client(app.base).register(email, 'Alpine', 'small blue spruce')
    await page.setViewportSize({ width: 375, height: 720 })
    await page.goto(app.base + '/login')
    await field(page, 'Email').fill(email)
    await field(page, 'Password').fill('mistyped')
    await button(page, 'Forgot password?').click()
    await expect(field(page, 'Email')).toHaveValue(email)
    await expect(field(page, 'New password')).toHaveValue('')
    await button(page, 'Send code').click()
    await expect(page.getByRole('status')).toContainText('10 minutes')
    const code = (await smtp.next()).text.match(/\b\d{8}\b/)[0]
    await field(page, '8-digit reset code').fill(code)
    await field(page, 'New password').fill(password)
    await field(page, 'Confirm new password').fill('not the same')
    await button(page, 'Reset password').click()
    await expect(page.getByRole('alert')).toContainText('do not match')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await field(page, 'Confirm new password').fill(password)
    await button(page, 'Reset password').click()
    await expect(page.getByRole('status')).toContainText('Sign in with your new password')
    await expect(field(page, 'Password')).toHaveValue('')
    await field(page, 'Password').fill(password)
    await button(page, 'Sign in').click()
    await button(page, 'Account').click()
    await page.setViewportSize({ width: 1280, height: 880 })
    await field(page, 'Current password').fill(password)
    await field(page, 'New password').fill('bright green needles')
    await field(page, 'Confirm new password').fill('bright green needles')
    await button(page, 'Change password').click()
    await expect(page.getByText('Password updated', { exact: true })).toBeVisible()
    await button(page, 'Sign out').click()
    await expect.poll(async () => (await (await page.request.get(app.base + '/api/me')).json()).user).toBeNull()
  } finally {
    await app.stop()
    await smtp.close()
  }
})

test('the link in the email opens a password form in a new tab, including for an existing session', async ({ page }) => {
  const smtp = await startMockSmtp()
  const app = await boot({ MIRALEAF_SMTP_URL: smtp.url })
  try {
    const email = 'seaglass@example.test'
    await page.goto(app.base + '/reset-password')
    await field(page, 'Email').fill(email)
    const data = { email, name: 'Sea glass', password: 'sea-breeze-crystal', uiLanguage: 'en' }
    expect((await page.request.post(app.base + '/api/auth/register', { data })).status()).toBe(201)
    await button(page, 'Send code').click()
    const mail = await smtp.next()
    const link = mail.text.match(/https?:\/\/\S+/)[0]
    expect(link).toBe(app.base + '/reset-password')
    await page.goto(link)
    await expect(field(page, 'Email')).toHaveValue(email)
    await expect(field(page, 'Email')).toHaveAttribute('readonly', '')
    await field(page, '8-digit reset code').fill(mail.text.match(/\b\d{8}\b/)[0])
    await field(page, 'New password').fill('shallow jade shoal')
    await field(page, 'Confirm new password').fill('shallow jade shoal')
    await button(page, 'Reset password').click()
    await expect(page).toHaveURL(app.base + '/login')
    await expect(page.getByRole('status')).toContainText('Sign in with your new password')
    expect((await (await page.request.get(app.base + '/api/me')).json()).user).toBeNull()
  } finally {
    await app.stop()
    await smtp.close()
  }
})

test('without SMTP the sign-in form offers administrator help in Chinese', async ({ page }) => {
  const app = await boot()
  try {
    await page.addInitScript(() => localStorage.setItem('miraleaf.lang', 'zh'))
    await page.goto(app.base + '/login')
    await button(page, 'Chinese').click()
    await expect(page).toHaveURL(app.base + '/login?lang=zh')
    await button(page, '忘记密码？').click()
    await expect(page.getByRole('status')).toContainText('联系管理员')
    await expect(button(page, '发送验证码')).toHaveCount(0)
  } finally { await app.stop() }
})

test('a second registration in the same window needs a sign-up code, separate from recovery', async ({ page }) => {
  const smtp = await startMockSmtp()
  const app = await boot({ MIRALEAF_SMTP_URL: smtp.url })
  try {
    await page.goto(app.base + '/signup')
    await field(page, 'Name').fill('Evergreen')
    await field(page, 'Email').fill('evergreen@example.test')
    await field(page, 'Password').fill('distant summit trail')
    await button(page, 'Sign up').click()
    await button(page, 'Sign out').click()
    await page.getByRole('banner').getByRole('link', { name: 'Sign in' }).click()
    await button(page, 'Sign up').click()
    await field(page, 'Email').fill('juniper@example.test')
    await button(page, 'Send code').click()
    await expect(page.getByRole('status')).toContainText('juniper@example.test')
    const code = (await smtp.next()).subject.match(/\b\d{6}\b/)[0]
    await field(page, 'Code from the email').fill(code)
    await button(page, 'Sign in').click()
    await button(page, 'Forgot password?').click()
    await expect(field(page, '8-digit reset code')).toHaveValue('')
    await expect(button(page, 'Send code')).toBeEnabled()
    await button(page, 'Back to sign in').click()
    await expect(field(page, 'Email')).toHaveValue('juniper@example.test')
  } finally {
    await app.stop()
    await smtp.close()
  }
})
