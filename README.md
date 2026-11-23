<p align="center"><img src="web/public/favicon.svg" width="64" alt="Miraleaf"></p>

<h1 align="center">Miraleaf</h1>

<p align="center"><b>Open-source, self-hostable collaborative LaTeX editor with a DeepSeek research agent and an experiment ⇄ code ⇄ paper ontology.</b><br>
<a href="README.zh.md">中文</a> · <a href="docs/DESKTOP.md">Desktop app</a> · <a href="docs/SELF_HOSTING.md">Self-hosting</a> · <a href="docs/AGENT.md">Agent</a> · <a href="docs/SDK.md">SDK</a> · <a href="docs/ONTOLOGY.md">Ontology</a> · <a href="docs/ARCHITECTURE.md">Architecture</a> · <a href="docs/ROADMAP.md">Roadmap</a></p>

![Miraleaf workspace: editor, PDF, and the agent proposing a reviewable edit](docs/images/workspace.png)

Miraleaf is a collaborative LaTeX editor you can run yourself (`git clone` + `docker compose up`) or use as a hosted service at **[lunemira.com](https://lunemira.com)**. On top of real-time collaborative LaTeX, it adds two things research groups keep asking for:

1. **One agent for the whole writing flow.** A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) agent sees what you see — the open file, your selection, the latest compile errors, comments and the evidence graph — and works through project tools. It never edits silently: every change is a red/green proposal that you accept or reject hunk by hunk, merged onto the live document without overwriting your co-authors.
2. **An ontology that ties the paper to its experiments.** Claims in the text are linked to the artifacts (tables, figures, metrics) that support them, the runs that produced those artifacts, and the code commits and dataset versions those runs used. Training scripts log runs with one call; Miraleaf flags unsupported claims and numbers that disagree with the logged metrics, and exports everything as W3C PROV-O JSON-LD.

![Visual editing: PDF-like pages you can type into](docs/images/visual.png)

**Reviewer role:** [simulated peer review](docs/REVIEWER.md) — three reviewers and an area chair read the paper, anchor comments in the text, score it and produce a prioritised revision plan; the methodology is built in ([sources](agent/reviewer/methodology.md)), nothing is looked up at run time.

**New:** [Review insights and local project analysis](docs/INSIGHTS.md) — compare what OpenReview reviewers said about accepted and rejected papers close to yours; let the browser (or `miraleaf scan`) analyse your local experiment repo and link code, result files and paper statements into the graph, uploading a structural summary and never the source.

## Features

| | |
|---|---|
| **Real-time collaboration** | Yjs CRDT over WebSockets, live cursors and presence, owner / editor / viewer roles, invite links |
| **LaTeX** | compiled on your own computer by the desktop app (the server runs no TeX; it keeps only the latest PDF a member shared with the project, which each project can turn off): `latexmk` with pdfLaTeX / XeLaTeX / LuaLaTeX, structured error list with jump-to-line, SyncTeX both ways (double-click the PDF ↔ "Show in PDF"), autocompletion for `\ref`, `\cite`, `\input` and macros |
| **Files** | file tree, drag-and-drop upload, zip import/export, images/PDF figures, rename / set main file |
| **Review** | anchored comment threads that follow the text as it is edited, agent proposals reviewed per hunk with formula / number / `\label` / `\ref` / `\cite` preservation checks |
| **History** | named versions + automatic snapshots, per-file diffs, restore, activity feed |
| **Visual editing** | pages laid out like the PDF (paper size, one/two columns, fonts, indents, figure and table sizes read from the class, template and `.sty`), prose edited in place and saved losslessly; TikZ/algorithms rendered by LaTeX itself — see [docs/VISUAL.md](docs/VISUAL.md) |
| **Agent** | DeepSeek Harness runtime (locked-down profile: no shell, no filesystem) talking to Miraleaf over MCP; falls back to a direct DeepSeek Messages loop |
| **Ontology** | claims ⇄ artifacts ⇄ runs ⇄ commits/datasets, reproducibility checks, number cross-checks, PROV-O export, CLI + Python logger |
| **Two ways to run** | self-host with every feature and no limits, or use the hosted service at lunemira.com |

## Quick start

### Docker (recommended)

```bash
git clone https://github.com/miraleaf/miraleaf.git && cd miraleaf
cp .env.example .env            # set MIRALEAF_PUBLIC_URL and DEEPSEEK_API_KEY
docker compose up -d --build
open http://localhost:3000      # the first account you create becomes admin
```

### From source

Requires Node.js ≥ 22.13 (≥ 24.9 for the DeepSeek Harness agent; older Node uses the direct API loop). The server needs no TeX: LaTeX is compiled on each user's computer by the [desktop app](docs/DESKTOP.md) (macOS / Windows), which finds an installed TeX Live / MacTeX / MiKTeX or installs TinyTeX. The tests use a local TeX Live with `latexmk` to exercise that compiler.

```bash
npm install
npm run build
DEEPSEEK_API_KEY=sk-... npm start          # http://localhost:3000
npm run dev                                 # API + Vite dev server with hot reload
npm test                                    # API, collaboration, compile, agent (mock model), CLI
npx playwright test                         # two-browser end-to-end test
```

Production deployment (TLS, nginx, systemd, backups) is described in [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).

## Link experiments to the paper

Create an *ontology* access token (Account → Access tokens), then from your training code:

```python
from miraleaf_logger import log_run   # python/miraleaf_logger.py, standard library only

log_run(
    "mae-vit6-r075",
    metrics={"acc_1shot": 0.684},
    config={"mask_ratio": 0.75, "epochs": 200},
    datasets=[("miniImageNet", "v2-2024")],
    artifacts=[{"title": "Main table", "label": "tab:main", "metrics": {"ours": 68.4}}],
)  # records git HEAD and the remote automatically
```

or, from the training repository, `node path/to/Miraleaf/bin/miraleaf.mjs log-run --run-id mae-vit6-r075 --metric acc_1shot=0.684 --dataset miniImageNet@v2-2024` (`npm link` in the Miraleaf checkout makes it `miraleaf log-run`). Select a sentence in the editor and *Register claim*; link it to the artifact (or let the agent do both with “Extract claims”). Change a number in the text and the graph tells you it no longer matches the run. Details: [docs/ONTOLOGY.md](docs/ONTOLOGY.md).

## Use it from Claude Code or Codex

An outside agent can read the paper, comment and propose edits through MCP, with an access token of scope `agent` (Account → Access tokens):

```bash
claude mcp add --transport http miraleaf https://your-miraleaf/api/sdk/projects/<project-id>/mcp --header "Authorization: Bearer ml_…"
```

Its edits arrive as suggestions you accept or reject on the page, and each call answers the agent with the change as a git diff. There is also a one-file JavaScript client and command line (`sdk/miraleaf.mjs`). Details: [docs/SDK.md](docs/SDK.md).

## Hosted service

[lunemira.com](https://lunemira.com) runs Miraleaf as a service, run by the author, for people who would rather not keep a server, set up an outside agent or install the desktop app. A self-hosted instance has every feature this repository has, with no limits.

## License

Miraleaf is free software under the [GNU Affero General Public License v3.0 only](LICENSE) (`AGPL-3.0-only`): you may run it — on your own server too — study it, change it and share it. If you let others use a modified Miraleaf over a network, you must offer them its source under the same licence (`MIRALEAF_SOURCE_URL` sets the link the app shows). The sample paper and the templates are [CC0](templates/LICENSE): what you write with them is yours.

**Commercial licence.** To build Miraleaf into a product or service without the AGPL's obligations (for example, keeping your changes closed), a commercial licence is available from the copyright holder: support@lunemira.com.

**Name and logo.** "Miraleaf" and the leaf mark identify this project and its hosted service; the AGPL grants no rights to them. A version you change and distribute, or run for others, should carry its own name and logo.

**Third-party software.** Miraleaf is an independent implementation written from scratch; it contains no code from other LaTeX editors and is not affiliated with any of them. It is built on libraries under permissive licences (MIT, BSD, ISC, Apache-2.0) and fonts under the SIL Open Font License, listed with their notices in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The optional DeepSeek Harness SDK is installed only if you choose to, under its own licences. Other product names belong to their owners.

Contributions are welcome under [CONTRIBUTING.md](CONTRIBUTING.md), which includes a short contributor licence agreement.
