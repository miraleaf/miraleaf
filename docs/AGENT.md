# The research agent

Miraleaf has one agent conversation per project and user. It is meant to be the single place you go for help while writing — polishing a paragraph, fixing a compile error, answering a reviewer comment, checking whether a claim is supported — so you never copy text out of the editor or lose track of what changed.

## What the agent sees

Every message you send carries a `<miraleaf-context>` block built from your current view:

- the open file and cursor line,
- the selected text with its line range (“this paragraph” means the selection),
- the latest compile status and its first errors.

The selection chip in the composer shows what will be attached. Clear it to ask about the project in general. Comments (“Ask agent to address”), visual-view blocks (✦) and ontology claims (✦) open the same conversation with a prepared request.

**Visual / PDF** lets the built-in agent inspect individual pages on demand during a chat turn. It starts enabled when you open a project. Switch it off before sending to prevent new page reads. Only the signed-in window that sent the message can answer. External agents, reviewers and automated compile diagnostics do not have this access.

For example, ask “Compare the first page of Visual and the PDF. Where does the date under the author come from?” The agent can check the rendered title, including a generated date that never appears literally in the source. It reads Visual directly or uses a temporary preview when another view is open. The desktop app reads the local build even if PDF sharing is off. The browser reads the project's shared PDF. Inspection never triggers a full build or uploads the PDF file.

Each request sends the model the page number, page count, positioned text (up to 24,000 characters) and source of the page. A server configured for image input can also send a JPEG of that page. The tool reports truncation, unreadable text layers, pending edits and whether a PDF matches the current source. A local build reopened in another session can have unknown freshness. Check the PDF after recompiling if its freshness is uncertain.

After a failed or partial build, click **Ask AI for a fix** in the issues bar to send a request about that report. Compiling alone never starts a diagnosis. The request uses the first errors and nearby source lines, leaving your draft and selection alone. If no built-in model is ready, the request can wait for your external agent. Review any proposed edit before accepting it and compiling again.

For a local rewrite, the built-in agent can propose replacement text directly when the selection matches the source exactly once, matches the reported lines, is at most 6,000 characters long and has no pending proposal on its file. The prompt includes up to 320 characters on each side. The server checks the original file and pending proposals again before expanding `replace_selection` into a normal `propose_edit`. A changed file or a new proposal requires the agent to read the file and check the pending work again. Moving the cursor during a turn leaves the target unchanged.

The agent receives the proposal ID, preservation checks and warnings. It can request the full diff with `get_diff`. The author still reviews each change in place. External SDK clients continue to get the diff in the proposal response.

## Tools

The agent works only through Miraleaf's tools. They are one layer (`lib/agent/external.mjs`), the same an agent outside the server calls through the SDK ([SDK.md](SDK.md)); the built-in agent gets what an `agent` token gets, so it proposes and never accepts. Besides the project tools below it reads the library (`library_collections`, `library_search`, `library_item`, `library_network`, `library_published` without `apply`) and never changes it: what it reads may be written by others to steer it (a shared collection, a collaborator's paper), and a person's library is theirs to change, so the tools that save, update, tag, link or annotate are an outside agent's only. It has `cite`, which puts a saved paper in the bibliography and proposes the `\cite` at a place, and `get_diff` / `list_versions`. Edits answer with a git diff. A simulated reviewer keeps its own small set (`lib/agent/tools.mjs`).

| Tool | What it does |
|---|---|
| `project_overview` | files, outline, last compile, open proposals/comments, ontology stats |
| `read_file`, `search_project` | numbered file reads and project-wide search |
| `inspect_page` | built-in chat only. Read `view: visual` or `view: pdf` at a physical `page` (1-based). Defaults to the visible page in the active view, otherwise page 1. |
| `propose_edit`, `create_file` | create a **proposal**; nothing changes until the user accepts hunks |
| `compile_project` | ask the user's desktop app to compile, return errors with file:line; answers at once when the user has no desktop app on the project (the app's event socket says `?client=desktop`) |
| `diagnose_compile` | on request, read the user's latest build errors, nearby source lines and report freshness without recompiling |
| `get_user_context` | the current file/selection |
| `list_comments`, `add_comment`, `reply_comment` | review threads; authors are named, the agent's own messages as "Agent (for X)" |
| `lookup_reference` | arXiv / Crossref lookup by title, arXiv id or DOI, with a BibTeX entry as those services give it; the agent writes bibliography entries only from here |

A thread can be handed to the agent from the thread itself: the button on a comment (`POST /api/projects/:id/comments/:commentId/agent`) or a reply that mentions `@agent` / `@ai`. The server writes the prompt (the commented text, the thread, the instruction) and the conversation shows a one-line summary instead. Proposals made in that turn answer the thread (`proposals.comment_id`, also settable with `propose_edit`'s `comment_id`): once all of them are settled and a hunk of one was accepted, the thread is resolved.

| `ontology_overview`, `ontology_add_claim`, `ontology_add_node`, `ontology_link` | the evidence graph |
| `list_proposals` | open proposals with who made each and every hunk's lines, removed and added text, so the agent builds on a collaborator's pending suggestion instead of proposing a conflicting one |

Proposals are checked for preservation of formulas, numbers, `\label`, `\ref` and `\cite` keys; the review card warns when any of them changed.

An agent that proposes again for lines one of its own open proposals already rewrites replaces that proposal there (`supersede` in `lib/proposals.mjs`; `replaces` in the tool's answer; status `superseded` when nothing of the earlier one is left): asked to change a paragraph a second time, it leaves one pending rewriting, not two. A collaborator's suggestion, an insertion, and a proposal that answers another comment thread are not withdrawn this way.

The agent panel repeats no diff. Under the conversation it lists one link per changed passage (`web/src/components/ChangeRefs.jsx`: the heading it is under, its line, its first words, accept and reject): a link opens the change on the Visual page, or goes to its line in the source editor, where it is marked.

## Agents that run elsewhere

The same tools are open to an agent outside Miraleaf (Claude Code, Codex, a script) with a personal access token of scope `agent`: over MCP at `/api/sdk/projects/<id>/mcp`, over plain HTTP, and through the one-file client in `sdk/`. An edit is still a proposal that a person accepts; the call answers with the change as a git diff, and `list_proposals` / `get_diff` show pending changes and the changes since a version the same way.

How it is told to work — the rules, and a playbook per kind of work that the `guide` tool returns — is in the official agent plugin, `agent/plugins/miraleaf/`; people connect one from the plug in the Agent panel, and `/help/agents` explains it to them.

What any agent writes — the built-in one or one outside — is filed under it in the project's record of AI use (`lib/agent/identity.mjs`, `lib/aiuse.mjs`): the built-in agent with its backend and model, an outside one with its token's name, its client and version, and the model it names with `identify_agent`. Proposals and comments show it by that name, and Submit → Export drafts the AI-use statement from the record ("The record of AI use" in [SDK.md](SDK.md)). Agents can also audit the bibliography, check that cited works support their sentences, log experiment runs, check claims against them, and offer files their code made (`bib_audit`, `citation_contexts` / `citation_record`, `ontology_log_run`, `claim_check`, `put_file`; the `verify` and `results` playbooks). An outside agent can connect by address alone, through OAuth.

Everything agents are told about how to work comes from agent plugins, the official one included: playbooks, rules, review venues and reviewers, composed in layers — official, the server's, the person's, the project's (the puzzle piece in the Agent panel; "Agent plugins" in [SDK.md](SDK.md)). The built-in agent follows the composition too: added rules go into its prompt, it reads added playbooks with `guide`, and its review rounds take the venue and reviewers from it.

Such an agent brings its own model, so a server without one still offers everything: it plays a simulated review from the instructions `review_start` returns, answers comment threads marked `asksAgent`, reads the library's PDFs on its user's computer and files notes and aspect answers. What people ask the agent inside the app then goes to it as well: with no model ready, a message in the agent panel, a request about a selection, a comment handed over and a review round are queued for the asker's own agent (`lib/agent/requests.mjs`; `list_requests`, `take_request`, `reply_request`, `finish_request`), and its replies and proposals show in the panel and on the page as the built-in agent's do. See [SDK.md](SDK.md).

## Backends

### DeepSeek Harness (default)

When `@deepseek-ai/dsh-sdk-client` is installed and Node ≥ 24.9, Miraleaf starts one DeepSeek Harness runtime (`sdk-minimal` profile) per active conversation via the TypeScript SDK. The overlay [`agent/miraleaf.cordis.yml`](../agent/miraleaf.cordis.yml):

- disables the persistent bash, terminal and filesystem tools — the agent cannot run commands or read the server's disk;
- mounts `dsh-mcp-client` pointed at `http://127.0.0.1:<port>/mcp` with a bearer grant that is bound to one project and one user.

The tools above therefore appear to the model as `mcp__miraleaf__*`. Sessions are stored in `data/dsh/<user>/` and resumed after restarts; idle runtimes are reaped after `MIRALEAF_AI_IDLE_MINUTES`. Turn events (`assistant/message`, `tool/result`) are streamed to the browser.

Because Harness is a plugin runtime, you can extend the agent without touching Miraleaf: add skills, a different model adapter, or extra MCP servers (for example your lab's experiment tracker) in another overlay and point `MIRALEAF_DSH_BIN`/patches at it.

### Direct DeepSeek API

With `MIRALEAF_AI_BACKEND=direct` (or automatically on older Node) Miraleaf runs a small in-process loop against DeepSeek's Anthropic-compatible Messages endpoint (`DEEPSEEK_BASE_URL`, default `https://api.deepseek.com/anthropic`) using the same tools.

### Configuration

| Variable | Default | |
|---|---|---|
| `DEEPSEEK_API_KEY` | — | required for any AI |
| `MIRALEAF_AI_BACKEND` | `auto` | `auto`, `dsh`, `direct`, `off` |
| `MIRALEAF_AI_MODEL` | `deepseek-flash` | e.g. `deepseek-v4-pro` |
| `MIRALEAF_AI_PAGE_IMAGES` | `false` | Enable JPEG page images only with a model and backend that accept image tool results. Positioned text remains available either way. |
| `MIRALEAF_AI_MAX_TOKENS` | `16384` | output cap per request |
| `MIRALEAF_AI_MAX_SESSIONS` | `8` | concurrent Harness runtimes |
| `MIRALEAF_AI_IDLE_MINUTES` | `5` | runtime reaping |
| `MIRALEAF_AI_MAX_STEPS` | `24` | tool steps per turn (direct backend) |

## Testing without a model

`test/mock-llm.mjs` is a scripted Messages-API server. `npm test` drives both backends through it — including a real DeepSeek Harness subprocess talking to Miraleaf over MCP — and asserts that proposals, claims and comments are created while files stay untouched until accepted.
