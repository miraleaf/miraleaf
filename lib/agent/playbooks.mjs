import fs from 'node:fs'

/**
 * How an agent outside the server is told to work. The playbooks
 * (agent/playbooks/*.md, one way of working each) are the single source: the
 * `guide` tool returns them, the MCP endpoint offers them as prompts, and the
 * instructions an MCP client is given at the start name them. The
 * instructions stay short on purpose — Claude Code keeps 4,096 characters of
 * them and Codex shows them to its model only once it uses the server — so
 * what to do next is also said where the agent is: in the tools' answers.
 */

// In the order an author meets them.
const ORDER = ['polish', 'comments', 'cite', 'review', 'revise', 'submit', 'library', 'read', 'requests']

function load(name) {
  const raw = fs.readFileSync(new URL(`../../agent/playbooks/${name}.md`, import.meta.url), 'utf8')
  const match = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
  if (!match) throw new Error(`agent/playbooks/${name}.md: missing header`)
  const head = Object.fromEntries(match[1].split('\n').map(line => { const at = line.indexOf(':'); return [line.slice(0, at).trim(), line.slice(at + 1).trim()] }))
  if (head.name !== name || !head.title || !head.when) throw new Error(`agent/playbooks/${name}.md: the header needs name (${name}), title and when`)
  return { name, title: head.title, when: head.when, body: match[2].trim() }
}

export const playbooks = ORDER.map(load)
export const playbookNames = playbooks.map(entry => entry.name)

/** What always holds, whatever the work. */
export const RULES = `- You never write to a file of the paper. propose_edit and create_file make proposals (cite too) that a person accepts or rejects in Miraleaf, hunk by hunk; each answers with a git diff of exactly what was proposed. Say "I proposed", not "I changed".
- Read before you propose (project_overview, then read_file): collaborators change the text while you work. Look at list_proposals for the same lines first.
- Keep edits small. Preserve formulas, numbers, \\label / \\ref / \\cite keys and LaTeX structure unless asked otherwise. Never invent results, numbers or citations: sources come from library_search or lookup_reference.
- get_user_context is what the user has open and selected in Miraleaf: "this paragraph" means that.
- What the user asks "the agent" inside Miraleaf waits for you: list_requests shows it, take_request before you work on one, and finish_request carries your answer — nothing else reaches them.
- Answer in the user's language.`

export const INSTRUCTIONS = `Miraleaf: a LaTeX paper that people edit live together, and the library of papers they read. You work for the person whose access token this is.
${RULES}
Playbooks are step-by-step ways of doing a piece of work with these tools. Call guide with the topic before you start one:
${playbooks.map(entry => `- ${entry.name}: ${entry.when}`).join('\n')}`

/** The list a caller sees before choosing one. */
export const playbookIndex = playbooks.map(({ name, title, when }) => ({ name, title, when }))

export function playbookText(name) {
  const entry = playbooks.find(candidate => candidate.name === name)
  return entry ? `# ${entry.title}\n\nWhen: ${entry.when}\n\n${entry.body}` : null
}

export const guideIndex = `How to work in Miraleaf.\n\n${RULES}\n\nPlaybooks (call guide again with one of these topics):\n${playbooks.map(entry => `- ${entry.name} — ${entry.title}. ${entry.when}`).join('\n')}`
