import { WebSocket } from 'ws'
import { boot, client } from './helpers.mjs'
import { Miraleaf } from '../sdk/miraleaf.mjs'

export async function setup(env) {
  const app = await boot(env)
  const alice = client(app.base)
  await alice.register('alice-queue@example.com', 'Alice')
  const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'paper' })
  const token = async (who, body) => (await who.post('/api/tokens', body)).data.token
  const join = async (email, name, role) => {
    const member = client(app.base)
    await member.register(email, name)
    await member.post(`/api/invites/${(await alice.post(`/api/projects/${projectId}/invites`, { role })).data.token}/accept`)
    return member
  }
  const paper = new Miraleaf({ url: app.base, token: await token(alice, { name: 'Claude Code', projectId, scope: 'agent' }) }).project()
  const panel = async (who = alice) => (await who.get(`/api/projects/${projectId}/agent`)).data
  const file = async name => (await alice.get(`/api/projects/${projectId}`)).data.files.find(entry => entry.path === name)
  const text = async name => (await alice.get(`/api/projects/${projectId}/files/${(await file(name)).id}/raw`)).data.toString()
  /** An open tab: the `agent` events it receives, as the workspace page does. */
  const tab = async (who = alice) => {
    const ws = new WebSocket(`${app.base.replace('http', 'ws')}/events/${projectId}`, { headers: { cookie: who.cookie } })
    const events = []
    ws.on('message', data => { const event = JSON.parse(data); if (event.type === 'agent' || event.type === 'reviews') events.push(event.type === 'agent' ? event.event : { type: 'reviews' }) })
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject) })
    return { events, close: () => ws.close() }
  }
  return { app, alice, projectId, paper, token, join, panel, file, text, tab, stop: () => app.stop() }
}
