# Architecture

By default Miraleaf runs one Node.js process (plus DeepSeek Harness subprocesses) with an embedded SQLite database, and a desktop app that compiles LaTeX on each user's computer. That keeps self-hosting to a single container while leaving clear seams for scaling the hosted service.

```
 Browser (React + CodeMirror 6 + y-codemirror + pdf.js + KaTeX)
   │  HTTPS /api/*          JSON REST (session cookie + CSRF header, or Bearer token)
   │  WSS   /collab/:file   y-websocket sync + awareness, one Y.Doc per text file
   │  WSS   /events/:proj   project event bus (files, comments, proposals, builds, agent stream)
   │  WSS   /events/me      one's own project list: a project joined, left, renamed or deleted anywhere (browser, desktop app)
   ▼
 bin/server.mjs ─ lib/server.mjs (wiring)
   ├─ lib/app.mjs          Express routes, auth guards, role checks, static UI
   ├─ lib/realtime.mjs     WebSocket upgrades, authorization, heartbeats and graceful shutdown
   ├─ lib/ordinary/        replaceable JSON handlers and the resident operation bindings
   ├─ lib/collab.mjs       DocManager: live Y.Docs, update-log persistence, server-side edits, relative-position anchors
   ├─ lib/blobs.mjs        content-addressed binary assets, migration, garbage collection
   ├─ lib/versions.mjs     per-file reverse deltas shared by versions and file activities
   ├─ lib/projects.mjs     projects, files, zip, versions (snapshots), restore
   ├─ lib/history.mjs      project activity and per-event text changes
   ├─ lib/snippets.mjs     single fragments (TikZ, plots) rendered by pdflatex for the browser-only Visual view; sandboxed, cached, rate-limited
   ├─ lib/builds.mjs       file manifest for the desktop app, per-user build reports, agent compile requests
   ├─ lib/comments.mjs     anchored comment threads
   ├─ lib/proposals.mjs    reviewable edits, per-hunk three-way merge onto the live doc
   ├─ lib/ontology.mjs     claim/artifact/run/commit/dataset graph, lint, PROV-O JSON-LD, run ingest
   ├─ lib/agent/           agent service, tools, MCP endpoint, DeepSeek Harness + direct backends; external.mjs: the same tools for outside agents (/api/sdk, SDK.md)
   ├─ lib/gitdiff.mjs      changes in git diff format (what the SDK answers an edit with)
   ├─ lib/quota.mjs        what each person may use: AI tokens counted, nothing limited
   ├─ lib/plugins.mjs      what a deployment adds without changing the code (lib/plugins/, web/src/plugins/; none in a plain install)
   └─ lib/store.mjs        SQLite (node:sqlite, WAL)
 shared/                   pure logic shared by server, browser and desktop app (diff, hunks, token checks, LaTeX parsing)
 desktop/                  Electron app: local latexmk, PDF, SyncTeX, snippets, TeX detection / TinyTeX (DESKTOP.md)
```

## Independent JSON API updates

Self-hosting uses the same handlers in-process by default. To isolate their releases, set `MIRALEAF_API_SOCKET_DIR` on the resident service to a private, read-only directory of Unix sockets. The resident process keeps the WebSockets, Yjs documents, SQLite writer, job queues and event bus. It authenticates each request, applies CSRF and scope checks, binds resource IDs, and rechecks identity before running the one operation allowed for that request. The worker handles validation, normalization and response formatting for project lists and creation, template lists, account preferences, library and subscription JSON endpoints. No session cookies, authorization headers, data directory or network access are needed there. Treat worker code as trusted server code because it handles private request and response data.

Give each release its own 16-character lowercase hexadecimal ID and directory. Start `node lib/ordinary/worker.mjs DIR/ID/api.sock ID` in the new release, with only its own socket directory writable. From the resident code version, run `node lib/ordinary/control.mjs activate DIR ID` with pointer write access under an exclusive deployment lock. The controller probes the protocol, action set and synthetic requests before atomically changing the pointer. Use `check DIR` to verify and `rollback DIR` to switch back. Keep the previous worker available, retire older workers with SIGTERM and wait for them to exit. A request stays with one worker. Connection failure before dispatch can use the embedded version. A lost reply after dispatch never triggers an automatic replay.

Changes to the resident service, operation bindings, authorization, storage, protocol or real-time code require a full deployment after connections and writes have drained naturally. Never start two document owners on one writable data directory.

## Collaboration model

Every text file is a `Y.Doc` whose `Y.Text('content')` is the file. The server holds the authoritative copy of open docs in memory, speaks the standard y-protocols sync/awareness messages, and persists edits as a write-ahead log. Viewers receive updates but their sync messages are ignored server-side.

Server-originated changes (accepting a proposal, restoring a version, an API upload) are applied as a line diff refined by a character diff inside each replaced block (`applyTextChange`). Connected editors therefore receive a minimal delta, and anything anchored with Yjs *relative positions* — comment ranges and ontology claims — keeps pointing at the same characters while co-authors type around it.

## Storage: what each operation costs

The server is one event loop, so capacity is set by how long any single operation holds it. The data layout keeps every frequent operation proportional to *what changed*, not to the size of the file or project:

| Structure | What it holds | What it buys |
|---|---|---|
| `files.state` + `file_updates` | a compacted Yjs state plus an append-only log of merged updates | persisting a typing pause writes the edit (bytes), not the document; the log is folded back after 200 flushes or 512 KB, when the last editor leaves, and on startup after a crash |
| `files.hash` | SHA-256 of the current content, refreshed lazily (`settle`) when someone asks | the build manifest, version diffs and `ETag`s are metadata queries |
| `blobs` | current binary files, shared PDFs, marked manuscripts and open file offers | identical assets share one copy |
| `version_files` | a manifest of paths, types, hashes, sizes and node IDs | unchanged files share a node, including across renames |
| `version_nodes` | a reverse patch per changed file state, linked to its newer state | the current file supplies the full content for every historical read |
| `history.diff` | two node IDs for direct text writes, or the changed lines for suggestions and individual decisions | an activity stays readable after a version expires or a suggestion is settled |
| text and symbol caches (LRU, keyed by hash) | decoded text / labels / citation keys of files nobody has open | reads of cold files never build a retained `Y.Doc`; memory is bounded by files being edited right now |

### Reverse history

Each chain follows a stable file ID. The newest node uses the live binary blob or the compacted Yjs state plus updates through `log_seq`. New typing can append to the log without changing that boundary. Compaction, binary replacement and deletion rebase just the newest patch in the same transaction as the file change. A deleted file has an empty base, so its inverse must contain all the bytes needed to bring it back. A full replacement can also cost as much as the original file.

To read a version, follow `newer` to the current file and apply the patches in reverse order. Each patch copies ranges from the newer bytes and inserts lost bytes, with optional compression. Check each result against the recorded size and SHA-256. Restoring validates the target before taking the automatic backup, which can expire the oldest automatic version. When clearing an automatic save or replacing an AI checkpoint, keep nodes used by other saves and activities. Reconnect the neighbours of each discarded node.

**Back up SQLite before upgrading.** Startup converts legacy ZIP archives to manifests, then walks each project's manifests from newest to oldest in a transaction. Older manifests have no file IDs, so migration matches paths. A failed conversion rolls back that project and stops startup. Garbage collection can then reclaim full blobs used only by converted versions. Older servers cannot read the converted history. To roll back, restore the matching backup.

A foreground project window checks the project event stream when returning online, coming back into view or after 60 seconds without events. Probes require the server's explicit `probe-ready` capability. A missing reply after 10 seconds or an unfinished handshake after 20 seconds starts the normal reconnect path. A frozen timer gets a fresh probe on resume. The checks never fan out to document sockets. The browser retains its Yjs documents in memory and checks the account before resuming. Closing the page can still discard unsynced edits.

Other load shed from the event loop: zip export compresses in worker threads, presence travels inside the event instead of triggering a refetch per client, one heartbeat timer serves every WebSocket, and hashed build assets are brotli-compressed once and kept.

## Proposals: why edits are three-way merged

An agent turn can take a minute; collaborators keep typing. A proposal stores the file text it was generated from (`base`) and the suggested text (`proposed`). Accepting hunk *i* computes `base + hunk i` and merges that change onto the *current* document with `applyLocalEdit` (from the original Harness plugin): disjoint edits are combined, an edit to the same paragraph is refused as a conflict, so nobody's newer work is overwritten. Rejecting a hunk rewrites `proposed` so the remaining hunks stay reviewable.

The listing (`GET /api/projects/<id>/proposals`) carries each proposal's hunks and checks, and its two texts only while they are short (200,000 bytes together): a longer one comes with `base` and `proposed` empty and `texts: false`, and `GET …/proposals/<proposalId>` gives it whole. A file of any length is compared by its lines (long files at the lines each side has once), so the hunks of a long file are its changes, not the file. Accepting every hunk of a proposal lets the server's other requests in between two hunks; meanwhile the proposal answers 409 to anyone else who would settle or rewrite it.

### Activity

`GET /api/projects/<id>/history` returns summaries. The History panel passes `?versions=1` to include saved versions on their activity rows. The save transaction records the latest project activity in `versions.history_seq`. Older saves use the last activity at or before their timestamp. The panel includes the latest 200 activities and the rows needed to reach the latest 200 versions. Each saved version can be previewed through its manifest and files. Restoring a version saves a backup of the whole project first.

Expanding an activity fetches `GET /api/projects/<id>/history/<seq>/diff` with the same project membership check. A suggestion records the proposed changes. Each acceptance records only the changes applied to the live text, excluding conflicts and intervening edits by collaborators. A rejection shows the proposed changes that were declined. These records stay with the project. Ordinary live typing still uses the collaboration log and version snapshots.

For older entries, the server can read matching public proposal changes, saved review excerpts or an intact proposal. If it cannot identify the changes for that event, it reports them as unavailable.

## Compilation

Compilation happens in the desktop app ([DESKTOP.md](DESKTOP.md)). It mirrors each project into a local build directory using the server's content manifest (only changed files are downloaded), so `latexmk` reruns incrementally. Compiles run with `-interaction=nonstopmode -file-line-error -synctex=1`, TeX's `shell_escape=f`, and `openin_any=p` / `openout_any=p` (no reads or writes outside the build tree) and a timeout that kills the whole process tree. A summary (status, issues, page count, log tail) is posted back, and — unless the project turns it off — the PDF, of which the project keeps the latest (`shared_pdfs` → `blobs`). Each PDF records the fingerprint of the source it was built from (main file, engine, every file hash), which is how the server knows a shared PDF is behind the source and when an upload would be redundant.

The log parser tracks TeX's `(./file.tex …)` nesting to attribute warnings to files and turns `file:line:` errors into clickable issues.

## Agent

See [AGENT.md](AGENT.md). In short: one conversation per (project, user); the user's current view is attached to each turn; the DeepSeek Harness subprocess has no shell or filesystem and reaches the project only through a per-session MCP grant served on loopback.

## Data

Everything lives in `MIRALEAF_DATA_DIR`: `miraleaf.sqlite` (+ WAL) and `dsh/` (Harness homes and sessions). Back up the directory (or `sqlite3 miraleaf.sqlite ".backup …"`) and you have the whole instance.

## Scaling the hosted service

The single-process design is deliberate for self-hosting. With compilation on users' machines and storage costs proportional to edits, one process is bounded by WebSocket fan-out and by memory for live documents. Past one core, the remaining seams for lunemira.com are agent runtimes (one subprocess per active conversation, capped by `MIRALEAF_AI_MAX_SESSIONS`), and sticky routing of `/collab/:file` by project if more than one web node is used.
