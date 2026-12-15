# SDK: Miraleaf for outside agents

Claude Code, Codex or a script of your own can work on a Miraleaf project the way the built-in agent does: read the paper, search it, comment, propose edits, look at what is pending — and work with the library: find what was saved (also inside the PDFs on your computer), cite it in the paper, tag, sort, link, and read the network the papers make.

There is one tool layer (`lib/agent/external.mjs`). An agent outside calls it with a personal access token; the built-in agent, which the server runs with DeepSeek, calls the same tools in-process. No tool calls a model: a server without one (`MIRALEAF_AI_BACKEND=off`) offers all of it, and what the built-in features ask DeepSeek to do, an outside agent does with its own model — including what people ask "the agent" inside the app, which then waits for their own agent ([below](#without-a-model-on-the-server)). The forms it comes in:

| Form | For | Where |
|---|---|---|
| MCP over HTTP | Claude Code, Codex and other MCP clients; nothing to install | `POST /api/sdk/projects/<project>/mcp` |
| One-file client | scripts (a JavaScript library), shells (a command line), MCP clients that start a command (stdio) | [`sdk/miraleaf.mjs`](../sdk/miraleaf.mjs), also served at `/sdk/miraleaf.mjs` |
| Plain HTTP | anything else | `POST /api/sdk/projects/<project>/tools/<tool>` |

Two rules hold in all of them.

**An edit is a proposal.** Nothing in the paper changes when an agent calls `propose_edit` or `create_file`: the change appears in Miraleaf as a suggestion on the page, and a person accepts or rejects it hunk by hunk, as with the built-in agent.

**A change is answered as a git diff.** The answer to an edit is the proposal's id and the change in `git diff` format against the file as it is now. Pending proposals, the changes since a saved version and what an accept wrote come back the same way. `git apply` takes these diffs as they are (the tests apply every one of them with git).

## Tokens

Account → Access tokens → scope **agent** (or **full**), optionally bound to one project. With a project chosen, the page shows the MCP address and the Claude Code command to paste.

| Scope | Can |
|---|---|
| `agent` | call `/api/sdk/…` and nothing else. In a project: read, search, comment, propose, browse proposals and versions, cite, play a review round, take and answer what its owner asked the agent in the app, the ontology tools, reference lookup, ask the desktop app to compile. In the owner's library (every collection they can read): search, add, tag, annotate, copy, link, store reference lists and answers. It never accepts an edit and never deletes |
| `full` | the above, plus `accept_proposal`, `reject_proposal` and `library_remove` (and the rest of the REST API, as before) |

A token never has more than its owner's role: a viewer's token reads and comments, an editor's also proposes. A token bound to a project is refused on any other. Bound, a `full` token has its full powers in that project alone: of what is the person's own it reads and adds to the library as an `agent` token does (it does not delete from it), and it imports agent plugins into its project, not as the person's. The collaboration and event sockets, which write to documents directly, open for a signed-in session or a `full` token only, so an `agent` token has no way around proposals. Tokens are stored hashed, listed with their last use, and revoked on the same page. What an agent writes is marked as the agent's ("Agent (for Alice)") in comments and proposals.

## Connecting an agent

In the app: the plug at the top of a project's Agent panel opens *Connect an agent* (`web/src/components/ConnectAgent.jsx`). It makes an `agent` token bound to that project, gives what to paste for Claude Code, Codex or any MCP client (and, with *PDFs on this computer* ticked, the form that runs the one-file client), and shows the token as connected once the agent has called with it. The page people are sent to is `/help/agents` (`web/src/pages/Help.jsx`, text in `web/src/help/agents.js`, both languages, readable signed out): how to connect, what to say, where the results are, what to do when something fails. Its *Community* links come from `MIRALEAF_WEBSITE_URL` and `MIRALEAF_DISCORD_URL` (an empty value hides one).

### Optional public tool descriptions

With `MIRALEAF_PUBLIC_MCP_CATALOG=on`, a directory can send an unauthenticated JSON-RPC `tools/list` request to `POST /api/sdk/mcp` to read the static tool schemas for an editor with a project-bound agent grant. The default is off. The catalog contains no project records, user settings or prompts. Authenticated clients still receive the list for their actual role and scope. Initialization, tool execution and all project-specific endpoints require sign-in.

Once connected, clients can use `resources/list` and `resources/read` to read the workflow index at `miraleaf://guide`. It reflects the same rules and playbooks as the signed-in `guide` tool. The stdio bridge also describes its four local PDF tools. Those tools run on the client computer and are absent from the remote catalog.

### Glama health checks

1. In the connector's **Admin** tab, choose the domain or endpoint you control. Serve the public JSON Glama provides at the exact HTTPS URL it shows. Keep the file available without authentication or redirects. Never include credentials in this file.
2. After verification, open **Admin → Test Profile**, choose **OAuth 2.0** and authenticate a dedicated non-admin account with an empty project. Select that project and grant `agent` access. Keep real data out of this account.
3. Check the timestamp of the next [Glama health check](https://glama.ai/mcp/faq). The optional public catalog alone does not authorize initialization. To retire a test profile, revoke the grant in the account settings and remove the profile.

### Check the hosted MCP connection

1. Create an empty project with a dedicated test account. Keep real manuscripts and shared collections out of that account.
2. In an OAuth-capable MCP client, add `https://miraleaf.lunemira.com/api/sdk/mcp` using Streamable HTTP. An initial `401` with a `WWW-Authenticate` header starts sign-in.
3. Sign in, select the test project and grant `agent` access. Run `tools/list`. You should see `propose_edit` but no `accept_proposal`. If you only see library tools, reconnect and choose a project.
4. For a one-time check, revoke the client under **Account → Access tokens** when finished. The old token will return `401`.

To reproduce this locally after installing dependencies, run `node --test test/oauth.test.mjs`. The test uses a temporary server and checks discovery, consent, tool access and revocation without a hosted account.

### Without a token: OAuth

An agent can also connect by the address alone (`lib/oauth.mjs`). The MCP endpoint answers an unauthenticated call with 401 and `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/api/sdk/projects/<id>/mcp"` (RFC 9728); the client reads the metadata there and at `/.well-known/oauth-authorization-server`, registers itself (`POST /oauth/register`, RFC 7591; public clients only, redirects to `http://localhost`, `127.0.0.1`, `[::1]` or `https`), and sends the person to `/oauth/authorize`, the consent page of the app (`web/src/pages/OAuthConsent.jsx`): who asks, what it may do (`agent` by default, or `full`), for which project (the one the address names, else one they choose or all). Allowing sends the browser back to the client with a code, which it exchanges at `POST /oauth/token` with its PKCE verifier (S256; a code works once, for ten minutes). What the client gets is an ordinary access token of the person's, named after the client, listed under Account → Access tokens and revoked there; it does not expire, so there is no refresh token.

```bash
claude mcp add --transport http miraleaf https://miraleaf.lunemira.com/api/sdk/projects/<project-id>/mcp
# then /mcp in Claude Code → miraleaf → Authenticate
codex mcp add miraleaf --url https://miraleaf.lunemira.com/api/sdk/projects/<project-id>/mcp
codex mcp login miraleaf
```

Anyone can register a client under any name and send a signed-in person a link to the consent page, so the page is built for that: `full` is never chosen beforehand by the request and is given for one project only (never the whole account), and a client that waits on another site, not on this computer, is shown as that site with a warning, whatever it calls itself.

The *Connect an agent* dialog shows these before a token is made. Tested with the MCP SDK's own client (what MCP clients such as Claude Code build on): discovery, registration, consent, exchange, the tools listed with the token (`test/oauth.test.mjs`). Not run: the browser step inside Claude Code's and Codex's own `/mcp` and `login` commands.

For scripts and agents started from a terminal, the one-file client does the same and keeps the result: `node miraleaf.mjs connect https://miraleaf.lunemira.com [--project <id>] [--full] [--agent claude|codex]` opens the consent page in the browser, waits for the answer on `127.0.0.1`, and saves address, token and project in `~/.miraleaf/config.json` (mode 600; `MIRALEAF_CONFIG` names another file), which the client reads when `MIRALEAF_URL` and `MIRALEAF_TOKEN` are not set; `--agent` then installs the plugin for that agent. The saved token goes to the address it was saved for and to no other: with `--url` or `MIRALEAF_URL` naming another server (another scheme, host or port), the client and `doctor` behave as if no token were saved, and say so. What the server's metadata names is not trusted either: the authorisation, token and registration endpoints must be http(s) addresses on the address given, and the browser is only ever opened with an http(s) address, by a command that no shell reads (`open`, `xdg-open`, on Windows `rundll32 url.dll,FileProtocolHandler`). A server that gives another address as its own (`issuer`, from `MIRALEAF_PUBLIC_URL`: a server behind a proxy asked at `http://127.0.0.1:…`, an https site asked over http) is connected to at that address instead, once and with a line saying so, and the token is saved for that address; this is refused from a public address to one of this computer (the sign of `MIRALEAF_PUBLIC_URL` left unset) and from https to http. `node miraleaf.mjs doctor` checks what stands between the computer and the server — Node, the address, OAuth offered, the token (wrong or revoked), the project, the MCP endpoint (tools listed), the PDF folder and reader, and whether `claude mcp list` / `codex mcp list` have the server — and prints the fix for each failure.

### By hand, with a token

Claude Code (checked with 2.1.316: `claude mcp list` reports the server connected):

```bash
claude mcp add --transport http miraleaf https://miraleaf.lunemira.com/api/sdk/projects/<project-id>/mcp --header "Authorization: Bearer ml_…"
```

Codex, in `~/.codex/config.toml` (run with Codex CLI 0.167):

```toml
[mcp_servers.miraleaf]
url = "https://miraleaf.lunemira.com/api/sdk/projects/<project-id>/mcp"
bearer_token_env_var = "MIRALEAF_TOKEN"
default_tools_approval_mode = "approve"    # for runs without a person at the prompt
```

With the token in the file instead of an environment variable (what the dialog gives; run with 0.167): `http_headers = { Authorization = "Bearer ml_…" }` in place of `bearer_token_env_var`. `codex mcp add miraleaf --url … --bearer-token-env-var MIRALEAF_TOKEN` writes the first form, and `codex mcp add miraleaf --env MIRALEAF_URL=… --env MIRALEAF_TOKEN=… -- node /path/to/miraleaf.mjs mcp` the stdio one.

The last line matters for `codex exec` and other non-interactive runs: without it every tool is refused with "MCP tool call requires approval, but approval policy is never". The same can be given for one run, leaving the file alone: `codex exec -c 'mcp_servers.miraleaf.url="…"' -c 'mcp_servers.miraleaf.bearer_token_env_var="MIRALEAF_TOKEN"' -c 'mcp_servers.miraleaf.default_tools_approval_mode="approve"' "…"`. Run it in Codex's usual `workspace-write` mode: told that its sandbox is read-only, the model concluded that it may not take requests or propose edits either, although those are calls to Miraleaf and not writes to disk.

Any MCP client that speaks Streamable HTTP works the same way: the address above and an `Authorization: Bearer` header. With a token bound to a project the address can be the short one, `/api/sdk/mcp`; with a token that is not bound, that address serves the library's tools alone. The endpoint is stateless (one JSON answer per POST, no session, no event stream).

The one-file client is also a stdio MCP server. It forwards to the same endpoint and adds the tools that need the PDFs on your computer (searching inside them, reading one, importing files: [below](#pdfs-on-this-computer)), so this is the form to use when the library's PDFs matter:

```bash
curl -fsSLO https://miraleaf.lunemira.com/sdk/miraleaf.mjs
claude mcp add miraleaf -e MIRALEAF_URL=https://miraleaf.lunemira.com -e MIRALEAF_TOKEN=ml_… -- node /path/to/miraleaf.mjs mcp
```

```toml
[mcp_servers.miraleaf]
command = "node"
args = ["/path/to/miraleaf.mjs", "mcp"]

[mcp_servers.miraleaf.env]
MIRALEAF_URL = "https://miraleaf.lunemira.com"
MIRALEAF_TOKEN = "ml_…"
```

Set `MIRALEAF_PROJECT` as well when the token is not bound to a project.

### Gemini CLI

Install the extension to connect to the hosted Miraleaf instance:

```sh
gemini extensions install https://github.com/miraleaf/gemini-cli-extension
```

Start a new Gemini CLI session, then run `/mcp auth miraleaf` if Miraleaf asks you to sign in. On the consent screen, select the project you want the agent to work on. Ask it to read the methods section and propose one clarity edit. Review the proposed edit in Miraleaf.

For a self-hosted instance, add its MCP endpoint directly:

```sh
gemini mcp add miraleaf https://your-miraleaf.example/api/sdk/mcp --transport http
```

## How an agent learns to work here

Tool descriptions say what each tool does; four more things say how to go about a piece of work, all from one source, the playbooks of the official plugin (`agent/plugins/miraleaf/skills/`, composed by `lib/agent/playbooks.mjs` with any others: "Agent plugins" below): one page each for reworking a passage (`polish`), answering comment threads (`comments`), finding a source and citing it (`cite`), a simulated review (`review`), a revision after real reviews (`revise`), the checks before submitting (`submit`), keeping the library in order (`library`), reading a saved paper (`read`), working through what was asked in the app (`requests`), checking evidence (`verify`), reporting experiments (`results`) and drafting a research survey (`survey`).

| Where | What it carries | Who sees it |
|---|---|---|
| MCP `instructions` | the rules that always hold, then the list of playbooks with when each applies; kept under 3,200 characters | Claude Code loads them at the start and keeps 4,096 characters. Codex gives them to its model once it uses one of the server's tools (probe, CLI 0.167: a marker placed only in the instructions was repeated after the first tool call, and not before) |
| the `guide` tool | without a topic the rules and the list; with a topic that playbook | every client: it is a tool |
| MCP prompts | each playbook as a prompt with an optional `request` argument | Claude Code lists them as commands (`/miraleaf:review`, by its documentation; not tried in its interface). `codex exec` never asks a server for its prompts (same probe) |
| tool answers | what to do next, where it is needed: `project_overview` names the guide, `list_requests` says to take a request and answer through `finish_request`, `review_start` carries each role's instructions | every client, at the moment it matters |

The last row is the one to rely on: in the first Codex run on the request queue the instructions already said to take a request before working, and the model did not until `list_requests` said so in its answer. A test holds the playbooks to the tool layer: every tool and argument they name in backticks must exist (`test/sdk-guide.test.mjs`).

With Codex (`gpt-6-luna`, one run each, `e2e/scratch/codex-run.mjs`): asked to cite "the paper I saved about that" at a place in the method section, it called `guide` with `cite` first, then `project_overview`, `library_search`, `read_file` and `cite`, and ended with the entry proposed in `refs.bib` and the `\cite` at the place; told only that something asked in Miraleaf was waiting, it called `guide` with `requests`, then `list_requests`, `take_request`, read the two sections and closed the request with `finish_request`, the answer showing in the panel.

### Writing and discussing a first draft

A message about a research survey, a comment or a citation gets the corresponding guidance on that turn. The built-in agent receives it alongside the request. Outside agents should read the optional `editorial` array on `take_request`. Each entry contains a topic, the layer that supplied it and the guidance itself. A project can replace or disable individual playbooks. Reviewer rounds have their own instructions.

A handoff includes the previous answer and its links. When there are linked comments, `discussion` previews up to three threads with open questions first. Each preview shows the root and up to two recent replies. Use `list_comments` for the full exchange. Check the current quotation and read the paragraph again before responding. A note that would fold in the margin can elicit a 422 before anything is posted. Shorten it or pass `detailed: true` for an intentional long explanation. Ordinary human comments are unaffected.

First drafts in a single LaTeX file can return `readerQuestions` with the proposal. They can flag missing citations, a ranking in the abstract despite stated limits on comparison, labels that might be crossed by a later TikZ line, and missing explanations for figures and tables. Check the rendered page to judge actual overlap. Review any `citationWarnings` about citation commands and biblatex options. Inspect them in context. They neither certify a draft nor change the file. A new arXiv-only reference in a hand-written bibliography can also return `preprintsToVerify`. Verify each id and propose a correction when warranted. A multi-file manuscript still needs a whole-paper pass.

## Agent plugins

Everything an agent is told about how to work comes from plugins, the official one included — the pattern of DeepSeek Harness ("everything is a plugin"), applied to what is text here. The core (`lib/agent/playbooks.mjs`) holds no content of its own: it composes plugins and hands the result to whatever consumes it. A plugin is a folder laid out as Claude Code and Codex lay out theirs, so one folder serves all three (`lib/agent/plugin-format.mjs`):

```
house-style/
  .claude-plugin/plugin.json      { "name", "version", "description" }   (or .codex-plugin/plugin.json, or plugin.json)
  rules.md                        standing rules
  skills/<name>/SKILL.md          a playbook: `name`, `description` (when it applies), `tools` it needs; `disabled: true` switches one off
  playbooks/<name>.md             the same in Miraleaf's own header (name, title, when)
  venues/<key>.md                 a review venue: `name`, `rating` (its scale), `zh`; the text is what its form asks; `disabled: true` hides one
  reviewers/<seat>.md             a reviewer of the panel, seat rigor, novelty or clarity: `en`, `zh`, `label`; the text is its brief
```

A plugin is text, never code. Code that changes a server is a deployment plugin (`lib/plugins.mjs`), installed by whoever runs it.

**What consumes what.** Rules and playbooks become the MCP instructions (the official rules, the added rules, every playbook named; cut to stay within the 4,096 characters Claude Code keeps, however much is composed), the `guide` tool, the MCP prompts, `userRules` in the answer of `project_overview`, and the built-in agent's prompt (`builtinAddendum`: the added rules, the added playbooks by name, read with `guide`). Venues and reviewers become the review panel: the Reviewer panel's list of conference forms, and the instructions of each reviewer in a round — the built-in agent's and the one an outside agent plays (`venueForRound`; a round keeps the venue and reviewers it was started with, so changing a plugin later does not change it).

**Layers.** A person's agents get one composition, made of ordered layers, the way a Harness profile is its bundles and then its patches:

| Layer | What | Changed by |
|---|---|---|
| official | `agent/plugins/miraleaf/`: the official playbooks, the rules, the conference venues (generic, ICLR, NeurIPS, AAAI) and the three reviewers | the code (it is the same folder format) |
| server | plugin folders given with `MIRALEAF_AGENT_PLUGINS` (a plugin folder or a folder of them; several separated by `:`), read at start — a folder that does not read stops the start with the reason | whoever runs the server |
| personal | the person's own, in the order imported | the person |
| project | the project's own, for every member's agents while working there; closest to the work, so last | an editor of the project |

Each layer patches the ones before it by name: a playbook, venue or reviewer seat of a name already there replaces it, a new name is added, an entry with `disabled: true` takes it out; rules are added. The official rules open every composition and stay, since they describe what the tools enforce; added rules win on how to work where the two differ, and an edit stays a proposal whatever a rule says. A playbook says what it needs (`tools:`), as a Harness plugin declares what it injects: it is not offered to an agent that lacks one (the built-in agent has no request queue, for example). `plugin resolve` (or `GET /api/sdk/plugins/resolved`, or *In force* in the app) shows the composition with the layer and plugin of every part — what `--dump-config` is to a Harness profile.

Limits: 20 plugins a person and a project, 40 playbooks and 20 venues a plugin, 12,000 characters a playbook, 4,000 of rules.

**Who may change them**: the person, in the app or with a token of scope `full`; a project's, an editor there. An `agent` token reads them and is refused the rest: an agent that could import a plugin could rewrite what every later agent is told — a page it read would only have to ask. Reading: one's own, the official and the server's, and the project's of a project one is a member of. A project's plugins go with the project, a person's with the account.

- In the app: the puzzle piece at the top of the Agent panel (also on the Account page) opens *Agent plugins* (`web/src/components/AgentPlugins.jsx`): the layers with their plugins, each unfolding into its pages; import a `.zip` of a folder or one `.md` (named after the file) into *Mine* or *This project*; switch, download as a `.zip`, delete; *In force*.
- Command line: `plugin list`, `plugin resolve`, `plugin show <name>`, `plugin export <name | official> <folder>`, `plugin import <folder | file.md | git address[#folder]> [--name NAME] [--to-project]`, `plugin enable | disable | remove <name>`. A git address is cloned where the command runs (the server fetches nothing); only its text files are read. A symbolic link in a plugin folder or repository is never followed (what it points to on the computer would be uploaded as the plugin's text): the repository is cloned with `core.symlinks=false`, links are left out and listed (`skipped` in the answer, a line on standard error), and a `#folder` that is a link is refused. `plugin export` writes inside the folder named only: a file path from the server with `..`, a root, a drive letter or a backslash, or one that would pass through a link out of the folder, stops the export before anything is written, and a file that is not part of a plugin folder (`plugin.json`, `rules.md`, `skills/<name>/SKILL.md`, `playbooks/`, `venues/`, `reviewers/`) is not written and is listed.
- JavaScript: `miraleaf.plugins()`, `.resolvePlugins()`, `.plugin(name)`, `.importPlugin({ files } | fields, { project })`, `.enablePlugin(name, enabled)`, `.removePlugin(name)`.
- HTTP: `GET /api/sdk/plugins[?project=]`, `GET /api/sdk/plugins/resolved[?project=]`, `GET /api/sdk/plugins/:id` (texts, and `files`, the plugin as a folder), `POST /api/sdk/plugins` (`{ files: [{ path, text }] }` or the fields; `project` for a project's), `PATCH …/:id` (`{ enabled }`), `DELETE …/:id`. Without `?project=`, a token bound to a project counts that project.

The usual way to improve on the official plugin: `plugin export official mine`, change the pages (and remove the ones you keep as they are), `plugin import mine`.

**Miraleaf as a plugin of Claude Code or Codex.** `node miraleaf.mjs plugin install claude` (or `codex`) writes a folder (`~/.miraleaf/agent-plugin`, or `--dir`) that is a marketplace of one plugin for both agents — the MCP connection with the token (`--pdfs`: this file run on the computer instead, for the library's PDFs) and one skill that says when Miraleaf applies and to ask `guide` — then runs the agent's own commands (`claude plugin marketplace add` and `claude plugin install miraleaf@miraleaf`; `codex plugin marketplace add` and `codex plugin add miraleaf@miraleaf`); `--print` shows them instead. The folder holds the token and is written for its owner alone. Checked with Claude Code 2.1.316 (`claude plugin list`: enabled, one skill and one MCP server; `claude mcp list`: `plugin:miraleaf:miraleaf` connected) and Codex CLI 0.167 (`codex plugin list`: installed, enabled; `codex mcp list`: the server with its bearer token), each in a throwaway configuration folder; not run with a model there.

With Codex (`gpt-6-luna`, one run, `e2e/scratch/codex-plugin.mjs`): a plugin whose rule says citations use `\citep` was imported, and the request to cite a saved paper ended with `~\citep{…}` proposed in the text.

## Tools

| Tool | What it does | Needs |
|---|---|---|
| `project_overview` | files, outline, last compile, open proposals and comments, ontology statistics | viewer |
| `guide` | how to carry out a piece of work, step by step: the rules and the list of playbooks, or one playbook by topic, the person's own plugins counted in; answers without a project too | viewer |
| `read_file`, `search_project` | numbered file reads, project-wide search | viewer |
| `get_user_context` | what the user has open and selected in Miraleaf right now | viewer |
| `propose_edit` | a proposal on one file, from exact replacements (`edits`) or a whole new `content`; answers with the git diff | editor |
| `create_file` | a new text file: created empty, its content proposed; answers with the git diff | editor |
| `list_proposals` | pending proposals, yours and collaborators': who, why, the hunks a reviewer decides on, the git diff | viewer |
| `get_diff` | no arguments: everything pending, as one diff; `proposal_id`: one proposal; `version_id`: what changed in the project since that saved version | viewer |
| `list_versions` | saved versions (named, and the automatic snapshots) | viewer |
| `accept_proposal`, `reject_proposal` | apply or drop a proposal, whole or one hunk; `accept` answers with what was written, `reject` with what is still proposed | editor, `full` token |
| `list_comments`, `add_comment`, `reply_comment` | comment threads anchored on a quote; `asksAgent` marks a thread whose last message calls for the agent (`@agent`) | viewer |
| `cite` | cite library items: finds the key the bibliography has, or proposes the BibTeX entry; with `path` and `after`, proposes the `\cite` there | editor |
| `review_start`, `review_comment`, `submit_review` | a simulated peer review the caller carries out: each role's instructions, anchored reviewer comments, structured reviews, the area chair's plan — or, for a journal venue (`journal`, `journal-biomed`, … docs/REVIEWER.md), the referees' decisions and the handling editor's decision letter | editor |
| `revision_points`, `revision_respond`, `revision_import`, `revision_letter` | a revision after real reviews: the reviewers' points of a decision letter with their threads, the authors' response to each, the response letter (docs/REVISION.md) | viewer to read, editor to write |
| `submission_check` | word counts by part and the findings of the project's submission profile: limits, required statements, figure files, undefined references (docs/SUBMISSION.md) | viewer |
| `get_review` | a review round, whoever ran it | viewer |
| `list_requests`, `take_request`, `reply_request`, `finish_request` | what the token's owner asked "the agent" in the app while the server has no model: see what waits (optionally holding the call until something does), take one with what the user was looking at, write into their agent panel, close it with the answer | editor |
| `compile_project` | ask the user's desktop app to compile; answers at once when none is open | editor |
| `lookup_reference` | arXiv / Crossref metadata and BibTeX | viewer |
| `ontology_overview`, `ontology_context`, `ontology_search` | the experiment–code–paper graph | viewer |
| `ontology_add_claim`, `ontology_add_node`, `ontology_link` | add to the graph | editor |
| `review_insights`, `openreview_paper`, `reviewer_methodology` | what the built-in agent consults when polishing for submission | viewer |
| `identify_agent` | say which model the agent is (and the tool that runs it, when its client does not tell): kept with the token, it goes into the project's record of AI use; answers without a project too | viewer |
| `bib_audit` | every entry of the project's .bib files held to where its paper is recorded (DOI at Crossref, arXiv id at arXiv, else the title on arXiv, Crossref, DBLP, OpenReview): verified, mismatch (fields named, an entry rewritten from the record offered as `fix`), hijacked, not-found, unverifiable, confirmed; about 40 s a call, `remaining` says what is left, and `notAudited` how many entries stand past the first 5,000, which are the ones audited (docs/LIBRARY.md) | viewer |
| `citation_contexts`, `citation_record` | every citation with the sentence that makes it and the library item of each cited work; a verdict on whether the work supports the sentence, with the passage it rests on checked against the pages that were read (`pages`: 1,000,000 characters in all at most); a doubt becomes a comment for the authors; a call reads 2,000 citations of a file and 5,000 of the project and names in `incomplete` the files it did not read to the end (docs/LIBRARY.md) | viewer to read, editor to record |
| `ontology_log_run` | runs of an experiment loop into the experiment graph: as objects, or `log`, a whole results.tsv / CSV / JSON Lines file; at most 2,000 runs a call, all of them logged or none (docs/ONTOLOGY.md) | editor |
| `claim_check` | what an agent found holding a claim to its runs and metrics (consistent, inconsistent, unbacked); a person confirms it | editor |
| `put_file` | offer a whole file the caller's code made (a figure as `data_base64`, a generated table as `text`), new or in place of one, from a `run`; a person accepts it; `accept_proposal` / `reject_proposal` and `list_proposals` handle these offers too | editor |
| `ai_use_statement` | what agents did in the project, by agent, kind of work and section, and a draft of the AI-use statement (`style` venue, guide or journal) | viewer |

Library tools (the caller's own library; they also answer without a project, at `/api/sdk/tools/…`):

| Tool | What it does |
|---|---|
| `library_collections` | the collections, with item counts and whether this project cites from each |
| `library_search` | saved items by title, authors, tags, notes, abstract, highlights and extracted answers; every term must occur; says where it matched |
| `library_item` | one item in full: abstract, notes, highlights with pages, links, answers, BibTeX |
| `library_add` | save a source: an arXiv id or DOI (metadata from arXiv / Crossref), a link, the fields themselves, or a PDF's file name and first page |
| `library_update` | fields, tags (replace, add, remove), note (replace, append), citation key |
| `library_create_collection`, `library_copy` | sort items into collections |
| `library_link` | relate two items (`cites`, `extends`, `discusses`, `contradicts`, `related`) or an item and a concept (`proposes`, `uses`, `builds_on`, `trained_on`, `evaluated_on`, `about`) |
| `library_set_references` | store a paper's reference list, from the text of its reference pages or already parsed |
| `library_network` | who cites whom, which papers cite the same works or share a concept, the works the collection cites most without holding them |
| `library_published` | where a preprint was published — venue, year, pages, DOI, read from the venue's own record; `apply` makes the item that version |
| `library_annotate` | keep a note on an item (an explanation, an answer), shown in the reader |
| `library_aspects`, `library_apply_extraction` | what a collection asks of every source, and filing the answers with checked quotes (`pages`: 1,000,000 characters in all at most) |
| `library_remove` | delete an item (`full` token) |

`cite` takes `support` as well: the passage of the cited work the sentence rests on (`quote`, `page`, and the `text` of the pages read, which the quote is checked against), kept as that citation's check.

A caller only sees the tools it may use: `accept_proposal` is not listed to an `agent` token, `propose_edit` not to a viewer. The built-in agent gets the same list as an `agent` token, less the tools that need the caller's own computer (`library_set_references`, `library_aspects`, `library_apply_extraction`), that play a review the server runs itself, or that work through the request queue.

## The record of AI use

Whatever an agent writes through these tools — a proposal, a comment, a review comment, a file offered, a citation's or a claim's check — is filed under the agent that did it (`lib/agent/identity.mjs`, table `ai_use`, `lib/aiuse.mjs`): the built-in agent with its backend and model, an outside one with the name of its token, the client and version it named itself as when it connected (MCP `initialize`; the one-file client sends `x-miraleaf-client`, from `MIRALEAF_AGENT` or what Claude Code and Codex set for the commands they run), and the model it said it is (`identify_agent`; the official rules ask for it once per session). People's decisions are recorded with it: what was accepted (words written anew, in which section) and rejected. Proposals and comments show the agent by that name ("Claude Code 2.1.316 (claude-opus-5-5)").

From the record come the *AI use* card of Submit → Export and `ai_use_statement`: per agent what was proposed, accepted and rejected, and a draft of the statement in four forms — `venue` (the paragraph conference and journal policies ask for), `guide` (the Chinese guideline on AIGC in academic publishing, 指南3.0: tool and version, time of use, parts, purpose), `journal` (Chinese journals: tool, purpose, scope) and `thesis` (a Chinese graduate thesis, below). The draft comes with notes for the authors: only what happened in Miraleaf is recorded, a model an agent did not name is missing, proposals made before the record began (a database from before it) are counted under an unnamed agent. The Submit checks warn when AI suggestions were accepted and the paper has no AI-use statement (docs/SUBMISSION.md). The record is a tool for disclosure, not proof of who wrote what: text pasted in from elsewhere is a person's edit to it.

### The process record, and the pages made from it

Rules on AI in a thesis or a submission have come to ask for more than a statement: the prompts and what was generated, the material from before the tool was used, the paper before and after the AI edits. The record keeps these as the work goes on, and hands them over as one page (`GET /api/projects/:id/ai-use/record`, `format=json|html`; the three buttons under the *AI use* card).

What is kept, beyond the above:

- **What was asked and what was answered** (`asked`, `answered`): a message in the agent panel, a request about a selection (with the selected text), a comment handed over, and the agent's replies — the built-in agent's and those of an outside agent that takes the request. They are written to the record when they happen, so clearing the conversation does not clear them; a request taken back before any agent had it leaves nothing. A member's questions and answers are shown to that member only; the record of another member counts them.
- **Every call of a tool on the project** (`called`): by an agent over MCP, over HTTP or from the command line, and by the server's own agent — all go through one place (`runTool` in `lib/agent/external.mjs`). The tool, what it was called with (long texts cut) and whether it went through; a call that only reads is in the record like one that writes, and the row is written before the tool runs, so what the call brings about follows it. Every member sees which tool was called; what it was called with is shown to the member whose agent it was. One exception: a look at the request queue that finds nothing waiting leaves no row (an agent left listening looks every few seconds).
- **The text of every change**: what a proposal would take out and put in is kept with the event when it is made, accepted (the hunks taken) or rejected — an accepted or rejected proposal no longer holds its difference.
- **Two versions** (History; `checkpointBefore`, `checkpointAfter` in `lib/aiuse.mjs`): the project as it stood before the first AI change was taken into it, kept for good, and as it stood right after the latest one (kept anew at each AI change taken, the earlier one dropped): between the two lies all the AI editing, with whatever the authors wrote meanwhile, and after the second only the authors' own edits. A project that took AI changes before these were kept has no "before" version, and the pages say so.
- **What the record cannot know**, added by the authors under the `thesis` statement (`PUT …/ai-use/disclosure`, editors): each tool's official address and the settings it was used with, and AI use outside Miraleaf. The site's own agent has this site's address and no settings a person can change.

The pages (`kind`), each a single file with no script and nothing fetched, served as a download:

| `kind` | What it is for | What it holds beside the record |
|---|---|---|
| `record` | to keep, or to answer a question about how a passage came to be | — |
| `thesis` | what a Chinese graduate thesis has to carry | the statement in seven items; a footnote per section in which AI changes were taken, as text and as `\footnote{…}`; where the material from before is; a table of where each common requirement is answered |
| `dossier` | what a venue asks for when it wants to see how AI was used | the venue statement; the three checkpoints (before AI, after the latest AI edit, final) and the link to the project's history; lines changed per file between them; what is left for the authors to write |

Requirements these were held to, each from its source as read on 2026-12-10:

| Source | What it asks | Where |
|---|---|---|
| 《规范研究生学位论文与实践成果中人工智能工具使用指南》第七条 | a statement with 名称、版本号、官方网址、具体用途、具体环节、参数设置、验证过程 | `thesis` statement, items 1–6 (address and settings from the authors' fields) |
| 同上，第八条 | 可追溯或可验证依据 at the defence | the record: time, tool, person, file and section of every entry |
| a university's notice, as a press article relays it | 保留提示词、生成内容等全过程记录；以脚注标识 | `asked` / `answered` / changes; the footnotes |
| a university's guidance (its own text) | an appendix saying 使用工具、使用方式、具体用途; 保留输入 AI 工具的重要原始材料以及生成内容 | `thesis` statement item 3; prompts with the selected text, and the changes |
| another university's rule, as the same article relays it | tool name, version, purpose, what was generated, and the material from before | statement; changes; the "before" version and each change's text before |
| a conference track's appeal procedure (its blog) | an online version with its history; a pre-AI checkpoint, a post-AI checkpoint, the final paper; an analysis that the AI edits added no substance and that the final paper was verified | `dossier`: the project link and History, the three checkpoints, what lies between them; the analysis is the authors' to write, from the changes listed |

Checked (2026-12-10; `test/ai-record.test.mjs`; scratch `e2e/scratch/ai-record.mjs`, Chromium and WebKit, both languages, the mock model): each requirement above as an assertion on the statement, the record and the pages; prompts with markup written as text; the pages opened from disk asking for nothing outside themselves; the authors' fields saved from the card and landing in the statement; another member's questions hidden; an outside agent's answer recorded under its name; calls made with the MCP reference client (one that reads, one that fails, one that writes) in the record under the client's name and version. On the live site since (2026-12-12 and 13, the real model, one run in Chromium and one in WebKit): the same path with an imported paper; a long project — a paper of 3,119 lines, 300 proposals by an agent token (200 accepted, 100 rejected), 60 comments, 372 calls: the record of 1,032 entries in order with the text of every change, the statement's counts, 40 footnotes, the three pages of about 670 KB each with every entry on them, another request answered meanwhile (the same locally: the record in 80 ms, a page in about 100 ms); and in the window of the desktop app (the installed 0.1.4 with a profile of its own): an archive uploaded, compiled on the computer, the three pages of the short and of the long project saved from the window, which stays on the project. Not checked: any school or venue taking these pages (none is known to have said it accepts a record an editor made); the save dialog the desktop app shows a person (the check put the files in a folder of its own); printing to PDF; Windows. Not done: the record does not know text pasted in from elsewhere, nor an outside agent's own prompts (what its person typed into Claude Code or Codex never reaches the server: its calls and what it filed do); the "after" checkpoint is the latest AI change taken, so an author who wants another point — say, after the one edit a venue asks about — names a version of History instead; the statement of a thesis is in Chinese only.

## The answer to an edit

`propose_edit` over MCP answers with the details and then the diff, as text:

```
{
 "proposalId": "f2006734-9cc0-41e5-a96d-3700d98a0828",
 "path": "sections/method.tex",
 "status": "open",
 "by": "Agent (for Alice)",
 "created": "2026-11-22T08:47:00.989Z",
 "rationale": "Active voice.",
 "hunks": [ { "index": 0, "lines": "12-13" } ],
 "added": 2,
 "removed": 2,
 "preservationChecks": "ok",
 "note": "Proposed, not applied: the file changes when a collaborator accepts it in Miraleaf."
}

diff --git a/sections/method.tex b/sections/method.tex
index 6273c17..46892a3 100644
--- a/sections/method.tex
+++ b/sections/method.tex
@@ -9,5 +9,5 @@
   \label{eq:loss}
 \end{equation}
 We use a masking ratio of $\rho = 0.75$ as in~\cite{ito2022mpr}. After
-pretraining, the decoder is discarded and a prototype classifier is fitted on
-the support set.
+pretraining, we discard the decoder and fit a prototype classifier on the support
+set.
```

Over plain HTTP and in the library the same answer is one JSON object with the diff in its `diff` field.

- The diff is against the live file at the time of the call, with three lines of context; the `index` line carries git's own blob ids. A new file is `new file mode 100644` from `/dev/null`, a deleted one the reverse, a binary file is named (`Binary files … differ`) and not shown. Paths are written as git does with `core.quotePath=false`.
- `hunks` are the pieces a reviewer accepts or rejects in Miraleaf, by `index` (what `accept_proposal` and `reject_proposal` take). A diff hunk can hold several of them when they are close together.
- `preservationChecks` is `"ok"`, or names the formulas, numbers, `\label`, `\ref` and `\cite` keys the change adds or drops, the same check the review card shows.
- Accepting merges onto the file as it is then: a hunk that overlaps a newer edit by a collaborator is left open and reported in `outcomes`, never forced.

## Citing

`cite` takes library items and, for each, finds the key to write:

1. an entry the project's `.bib` files already have for that paper (same DOI, arXiv id or title) — that key, whatever it is called there;
2. `library.bib`, when the item's collection is one the project cites from (the file is rewritten first if the item is new there);
3. otherwise a BibTeX entry proposed in the project's own bibliography file — the one `\bibliography{…}` names, or `references.bib`, created empty, when the project has none. Entries proposed in a row join one proposal, so there is one thing to accept.

A proposed entry follows the project's [submission target](LIBRARY.md). By default, `cite` checks preprints against publication metadata and uses the matching journal or proceedings record. A matching preprint in an editable project bibliography receives a replacement proposal under its existing key. The library item and its PDF stay unchanged. A mounted bibliography can reuse a verified cached record at refresh. Use `library_published` with `apply` only when the person wants to update their saved record.

Read `publicationChecks` on `cite` and `publication` on an arXiv id lookup. A match includes venue, year and available provenance. `not_found` means no match was returned. `ambiguous` indicates an unconfirmed record. `unavailable` means the check could not be completed. Keep unresolved preprints labelled as such. Verify the cited claim and page in the published version, since they can differ between versions.

With `path` and `after` (words copied from the file) the citation is proposed right after them, `~\cite{key}`; `pages` (`"33-35"`, for one item) makes it `\cite[pp.~33--35]{key}`, which is how a book is cited to the page; a citation already standing there takes the key in (`\cite{a,b}` becomes `\cite{a,b,key}`). The answer names each key and where it stands, and holds the git diff of everything proposed. `library.bib` is the one file written directly, as *Refresh library.bib* in the app does: mounting the collection was the consent.

## PDFs on this computer

The server keeps metadata; PDFs stay where the desktop app put them (`pdfs/<sha256>.pdf`, `index/<entry>.json`, see [LIBRARY.md](LIBRARY.md)). The one-file client reads that folder: `MIRALEAF_LIBRARY_DIR`, else the folder chosen in the desktop app, else its default. It adds `text/<sha256>.json`, the text of each PDF, read once — with `pdfjs-dist` when it is installed next to `miraleaf.mjs` (what the reader in Miraleaf uses), else with `pdftotext` (poppler).

| | |
|---|---|
| search inside | every term must occur in the paper; pages holding all of them, and holding them side by side, come first, each with the passage; a match that is only in a paper's reference list is marked and counts for little |
| read | an item's text page by page, and the file's path for agents that read PDFs themselves |
| index | reads the PDFs not read yet and, for papers whose reference list the server lacks, sends the reference pages to be parsed |
| import | a PDF or a folder: kept in the store, saved as an item, its reference list stored; a PDF already there is skipped |

What leaves the computer is only what a call needs: the first page of a PDF being imported (to find its arXiv stamp or DOI — a DOI is kept only when the title it resolves to is on that page), and the pages of a reference list from its heading on (parsed on the server into titles, arXiv ids, DOIs and years; the text is not kept). The desktop app sees what the client stored, and the reverse: it is one folder.

Over MCP these are `library_fulltext_search`, `library_pdf_text`, `library_index` and `library_import`, added by the stdio server (`miraleaf.mjs mcp`); a call works for about 40 seconds and says what is left, since MCP clients time calls out. An item identified only by its title (no DOI, arXiv id or link) has its PDF filed under that title: when `library_update` changes it, the client moves the PDF along.

## Without a model on the server

What the built-in features ask DeepSeek, an outside agent does itself and files through the tools, so the results land where the app shows them:

| In the app (needs the server's model) | Through the SDK |
|---|---|
| The agent panel; "ask the agent" on a selection; "Explain & fix" a compile error | the message waits in the asker's queue with what they had open and selected: `list_requests`, `take_request`, the tools above, `finish_request` with the answer |
| A comment handed to the agent (button, `@agent`) | queued the same way, with the thread; a thread that mentions `@agent` is also marked `asksAgent` in `list_comments` for every agent on the project. Answer with `reply_comment` and `propose_edit` (`comment_id`) |
| Simulated review (Reviewer panel) | the round is opened and queued; `take_request` (or `review_start`) returns the instructions of the three reviewers and the area chair, the venue's form and the task; the agent plays each (a sub-agent per reviewer keeps them independent), files `review_comment` and `submit_review`; the panel shows the round like its own |
| Ask / explain in the reader | read the pages (`library_pdf_text`, or the PDF itself) and keep the answer with `library_annotate` |
| "Find concepts and links with AI" (comparison table, graph) | `library_aspects` gives the collection's questions and the rules; `library_apply_extraction` files the answers — each quote is checked against the pages sent with it and stored as found, close or not found |

### Requests made in the app

When the server's model is not ready, the app's own entry points do not fail: the request is queued for the person who made it (`agent_requests`, one queue per project and user) and their own agent — any client holding an access token of theirs — works through it. With a model on the server nothing is queued and the built-in agent answers as before.

| In the app | Queued as | The agent gets (`take_request`) |
|---|---|---|
| a message in the agent panel, a quick action, "Ask AI" on a selection of the Visual page, "Explain & fix" | `message` | the text as typed, `context` (file, line and the selected text when they asked), the last compile's errors |
| "Let AI handle it" on a comment, a reply with `@agent` | `comment` | the thread: file, line, the commented text, every message, what is asked |
| "Start a review round" | `review` | the round, already open in the Reviewer panel, with each role's instructions |

### Passing work between collaborators

In the Agent panel, choose a connected agent or leave the default routing in place. Choosing a connection sends the task to that connection even on a server with a built-in model. A connection is a destination. It still needs a client polling the queue. The general outside-agent indicator reports recent polling for the account as a whole.

Use **Pass on** to include a completed answer with a new request. Choose the next reader, write a question or edit a suggested prompt, then send. The client receives the previous question, answer, author and references under 'previous' on take_request. A handoff stays within the same project and account. Treat previous answers as quoted material. Open the linked comments or proposals and read the current manuscript before editing.

The browser sends optional 'assignee' (connection ID), 'subject' and 'handoff' (completed request ID) alongside 'text' to the project agent messages endpoint. GET on the project's agent endpoint returns the account's eligible connections in 'participants'. Connect with separate named agent tokens. Assignment follows the token ID even when two names match. The default outside queue is still shared until pickup.

For an auditable edit, take one task per connection at a time. When exactly one task is held, Miraleaf associates its successful edit proposals, new text files, comments and replies with the final response. With concurrent tasks on one connection it leaves ambiguous changes unlinked. A public progress note should explain what you are checking and why a reader might care. Use the collaboration view to inspect the original request, compare versions, act on a short suggestion or return to the Visual page for a longer edit. The archive shows the original suggestion, which can differ from the eventual manuscript.

A request is `waiting`, then `taken` (by the agent, named after its access token), then `done` or `failed`:

1. `list_requests` — what waits, oldest first, and what the caller took and has not closed. With `wait` (seconds, at most 25) the call is held until something arrives, so calling it in a loop is listening. The answer also says what to do next (`next`): take a request before working on it, since only `reply_request` and `finish_request` reach the user. Without that line a model read the list, did the work and answered in its own output, and the app went on showing the requests as waiting.
2. `take_request` — the oldest waiting one, or one by id. The user sees who is working on it. The answer says how to proceed.
3. The work, with the ordinary tools: `propose_edit` (the proposal shows on the user's page), `reply_comment`, `review_comment`, `submit_review` … `reply_request` writes into the user's agent panel meanwhile: a message, or with `progress` a one-line note on what the agent is doing.
4. `finish_request` — `text` is the answer in the panel; `failed: true` closes it as not done, with the reason. A review round is closed by filing the area chair's meta-review, which closes its request too.

The panel shows a queued message as waiting for an outside agent, then the agent's name, its notes and replies as they come (the conversation is the record the built-in agent writes, and open tabs follow through the same events); the header says when an agent last asked for work. The person who asked can take a request back while it is open: it leaves the queue and the conversation (a review round nothing was filed in goes with it). An agent sees only its owner's requests; a thread someone else handed over is still answered through `asksAgent`, and a reply there settles their request. A request that is with one agent is refused to another, and handed back to the same one if it asks again.

```js
for (;;) {
  const request = await paper.nextRequest()             // waits for one and takes it
  try {
    // … read, propose, comment: request.request, request.context, request.thread, request.review
    if (request.kind !== 'review') await paper.finishRequest(request.requestId, { text: 'I proposed one change to the sentence you selected.' })
  } catch (error) {
    await paper.finishRequest(request.requestId, { failed: true, text: error.message })
  }
}
```

```bash
node miraleaf.mjs requests --wait 600      # hold on until something is asked (or ten minutes pass)
node miraleaf.mjs take                     # what was asked, the selection, how to proceed
node miraleaf.mjs answer <request-id> --text "reading sections/method.tex" --progress
node miraleaf.mjs done <request-id> --text "I proposed one change."
```

An agent that is not running does not see requests: nothing wakes Claude Code or Codex from the server's side, so a request waits until its owner's agent next asks (told to, or left listening with `requests --wait` / `nextRequest()`). Still on the server's model only: ask / explain in the reader and "Find concepts and links with AI" in the library, which an outside agent does on its own initiative with the tools above, not on a request from those buttons.

## JavaScript

`sdk/miraleaf.mjs` has no dependencies and runs on Node 18.3 or newer. Copy the file (or `npm install /path/to/Miraleaf/sdk`); types are in `miraleaf.d.ts`.

```js
import { Miraleaf } from './miraleaf.mjs'

const miraleaf = new Miraleaf({ url: 'https://miraleaf.lunemira.com', token: process.env.MIRALEAF_TOKEN })
const paper = miraleaf.project('<project-id>')        // or .project() with a token bound to one

const { content } = await paper.read('sections/method.tex', { startLine: 1, endLine: 60 })   // numbered lines
const source = await paper.text('sections/method.tex')                                       // the file as it is
const { matches } = await paper.search('prototype classifier')

const edit = await paper.edit('sections/method.tex', {
  edits: [{ oldText: 'the decoder is discarded', newText: 'we discard the decoder' }],   // each oldText must occur exactly once
  rationale: 'Active voice.',
})
console.log(edit.proposalId, edit.diff)                  // a git diff; the file itself is unchanged

await paper.comment('sections/method.tex', { quote: 'masking ratio', text: 'Why 0.75?' })
await paper.reply(commentId, 'It follows the cited paper.', { resolve: true })

for (const proposal of await paper.proposals()) console.log(proposal.by, proposal.rationale, proposal.diff)
const pending = await paper.diff()                       // everything pending, one diff
const since = await paper.diff({ versionId })            // what changed since a version from paper.versions()

await paper.accept(edit.proposalId)                      // token of scope full; answers with what was written

const library = miraleaf.library
const found = await library.search('cosine margin')      // .items: by metadata and notes; .fulltext.papers: pages inside the PDFs here
const item = found.fulltext.papers[0].item
const cited = await paper.cite([item.id], { path: 'sections/method.tex', after: 'the support set' })
console.log(cited.command, cited.diff)                   // \cite{…}; the proposed BibTeX entry and the proposed \cite

await library.add({ arxiv: '1706.90417', tags: ['translation'] })
await library.update(item.id, { addTags: ['few-shot'], appendNote: 'Uses a cosine margin.' })
await library.link(item.id, { concept: 'Prototype rectification', type: 'method' }, 'proposes')
await library.local.index()                              // read new PDFs; store missing reference lists
const { citations, mostCitedOutside } = await library.network()
```

Also on the library: `collections()`, `item(id)`, `createCollection(name)`, `copy(id, collectionId)`, `annotate(id, { page, text, note })`, `aspects()`, `applyExtraction()`, `local.import(file)`, `local.text(item)`, `local.pdf(item)`; on a project: `startReview()`, `reviewComment()`, `submitReview()`, `review()`, and for what was asked in the app `requests({ wait })`, `nextRequest({ timeoutMs })`, `takeRequest(id)`, `replyRequest(id, text, { progress })`, `finishRequest(id, { text, failed })`.

Also: `overview()`, `userContext()`, `createFile(path, content, { rationale })`, `reject(id, { hunk })`, `compile()`, `lookupReference({ query | arxiv | doi })`, `tools()`, and `call(name, args)` for any tool by name. A refusal is a `MiraleafError` with the server's message and HTTP `status`. Defaults come from `MIRALEAF_URL`, `MIRALEAF_TOKEN` and `MIRALEAF_PROJECT`, else from what `connect` saved (its token and project only with the address they were saved for).

For the references, the numbers and the record: `bibAudit({ keys, again })`, `citations({ path, key, uncheckedOnly })`, `recordCitation({ path, key, verdict, quote, page, pages, note })`, `logRuns({ runs } | { log: { text, name } })`, `claimCheck(claimId, outcome, note)`, `putFile(path, { data | text, run, rationale })`, `aiUse({ style, language })`, and on the client `identify(model)`. Outside the class: `connect(url, { project, scope })` (OAuth from a terminal, `authorize(url)` to open the page some other way) and `doctor({ url, token, project })`.

## Command line

The same file is the command line, for agents that work through a shell (`node miraleaf.mjs --help`; in a checkout also `miraleaf <command>` through `bin/miraleaf.mjs`):

```bash
export MIRALEAF_URL=https://miraleaf.lunemira.com MIRALEAF_TOKEN=ml_… MIRALEAF_PROJECT=<project-id>
node miraleaf.mjs overview
node miraleaf.mjs read sections/method.tex --lines 1:60
node miraleaf.mjs read sections/method.tex --raw > method.tex                             # the file as it is
node miraleaf.mjs search "prototype classifier"
node miraleaf.mjs edit sections/method.tex --old "the decoder is discarded" --new "we discard the decoder" -m "Active voice."
node miraleaf.mjs edit sections/method.tex --from method.tex -m "Rewritten locally."     # the whole file; "-" reads standard input
node miraleaf.mjs comment sections/method.tex --quote "masking ratio" --text "Why 0.75?"
node miraleaf.mjs proposals
node miraleaf.mjs diff                       # everything pending
node miraleaf.mjs diff --version <id>        # since a saved version (ids: versions)
node miraleaf.mjs accept <proposal-id>       # token of scope full

node miraleaf.mjs library search cosine margin              # saved items, and the pages inside the PDFs here
node miraleaf.mjs cite <item-id> --in sections/method.tex --after "the support set"
node miraleaf.mjs library add 1706.90417 --tag translation
node miraleaf.mjs library import ~/Downloads/papers         # PDFs into the library
node miraleaf.mjs library index                             # read new PDFs, store reference lists
node miraleaf.mjs library network                           # who cites whom, what is missing
node miraleaf.mjs library published <item-id> --apply       # a preprint becomes its published paper
node miraleaf.mjs cite <item-id> --in sections/intro.tex --after "as shown" --pages 33-35
node miraleaf.mjs library tag <item-id> --add few-shot

node miraleaf.mjs connect https://miraleaf.lunemira.com      # approve in the browser; saved in ~/.miraleaf/config.json
node miraleaf.mjs doctor                                     # what is wrong, with the fix
node miraleaf.mjs audit                                      # every .bib entry against its record
node miraleaf.mjs citations --unchecked                      # citations and their sentences, not checked yet
node miraleaf.mjs log-runs results.tsv                       # a loop's log into the experiment graph
node miraleaf.mjs put plots/ratio.png figures/ratio.png --run results#2 -m "Regenerated"
node miraleaf.mjs ai-use --style guide                       # the AI-use statement, drafted from the record
node miraleaf.mjs identify claude-opus-5-5                   # which model you are, for that record
```

`edit`, `new`, `cite`, `proposals`, `diff`, `accept` and `reject` print the git diff on standard output and the details on standard error, so `node miraleaf.mjs diff | git apply` brings pending changes into a local copy. `--json` prints the whole answer as JSON instead. A failure is one line on standard error and exit status 1.

## HTTP

Every call carries `Authorization: Bearer ml_…`.

| | |
|---|---|
| `GET /api/sdk` | who the token acts for, its scope, the project it is bound to |
| `GET /api/sdk/projects` | projects the token can work on |
| `GET /api/sdk/projects/:id/tools` | the tools this caller may use, as MCP tool definitions (JSON Schema inputs) |
| `POST /api/sdk/projects/:id/tools/:tool` | call a tool: the body is its arguments, the answer its result as JSON; errors are `{ "error": … }` with 400 (bad arguments), 403 (role or scope), 404 (no such tool, file, proposal) |
| `GET /api/sdk/tools`, `POST /api/sdk/tools/:tool` | the library's tools, without a project |
| `GET /api/sdk/plugins`, `GET /api/sdk/plugins/:id`, `POST`, `PATCH`, `DELETE` | the person's agent plugins; changing them needs the person (a session, or a `full` token) |
| `POST /api/sdk/projects/:id/mcp`, `POST /api/sdk/mcp` | MCP, Streamable HTTP |

```bash
curl -s https://miraleaf.lunemira.com/api/sdk/projects/$MIRALEAF_PROJECT/tools/propose_edit \
  -H "Authorization: Bearer $MIRALEAF_TOKEN" -H 'content-type: application/json' \
  -d '{"path":"main.tex","rationale":"Typo.","edits":[{"old_text":"teh","new_text":"the"}]}'
```

## Where the code is

`lib/agent/external.mjs` (the tool layer: who gets which tool, the MCP endpoint with its prompts, and `builtinSchemas` / `callBuiltin`, through which the built-in agent's backends call it), `plugin-format.mjs` (the plugin folder), `playbooks.mjs` (the composition and the texts made from it) with the official plugin in `agent/plugins/miraleaf/`, `agent-plugins.mjs` with `lib/routes/agent-plugins.mjs` (personal and project plugins), `reviewer.mjs` (`venueForRound`: a round's venue and reviewers from the composition), `external-library.mjs` (library tools and `cite`), `external-review.mjs` (a review round played from outside, and one queued from the Reviewer panel), `requests.mjs` (the queue of what was asked in the app) and `external-requests.mjs` (its tools), `lib/gitdiff.mjs` (the diff format), the routes under "agent", "comments", "simulated review" and "external agents" in `lib/app.mjs`, `sdk/` (client and local PDF index), `test/sdk.test.mjs`, `test/sdk-library.test.mjs`, `test/sdk-requests.test.mjs`.

The model runs on the caller's side, so these calls use none of the server's AI usage — including a review round and aspect answers, which the app's own buttons count against it.
