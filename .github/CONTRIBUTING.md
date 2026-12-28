# Contributing

Thanks for helping! Miraleaf is published under the AGPL-3.0, and the same code is also offered under a commercial licence (see the README). So that both stay possible, every contribution is made under the [Contributor License Agreement](CLA.md): you keep your copyright and license your contribution to the project, which keeps publishing it under the AGPL. To agree, write in your pull request: "I have read CLA.md and agree to it for this and my future contributions to Miraleaf."

Please keep to the [code of conduct](../CODE_OF_CONDUCT.md), and report security problems privately ([SECURITY.md](SECURITY.md)).

Only submit work you wrote yourself or may contribute; if part of it comes from elsewhere (code, data, text), name the source and its licence in the pull request. Test data should be made up for the test, not copied from real records.

## Setup

```bash
npm install
npm run dev          # API on :3000 (auto-restart) + Vite on :5173
npm test             # node --test: API, collaboration, compile, agent with a mock model, CLI
npm run test:e2e     # two-browser end-to-end (builds the UI, starts e2e/server.mjs)
npm run test:e2e:docker  # same suite in Linux with Chromium, requires Docker, Bash and tar
```

Use Node.js ≥ 22.13. For the browser tests, run `npx playwright install chromium` once. Local compile tests run when TeX is available (`latexmk`, `booktabs`, `pgfplots`, `synctex`). PDF compression also needs Ghostscript. The agent tests use a mock model. The DeepSeek Harness test runs on Node ≥ 24.9 with the optional SDK installed.

## A first contribution

Try [the sample](http://localhost:5173/demo) on your dev server. If the page renders something incorrectly, start with the smallest invented document that shows it. For a parser fix, add a case to [the document tests](../test/texdoc.test.mjs). For an interaction, use [the sample browser test](../e2e/demo.spec.mjs) as a starting point. Include what you tried and the result in your pull request.

## Layout

- `lib/` server modules (see docs/ARCHITECTURE.md), `shared/` pure logic used by server and browser.
- `web/src/` React UI; `templates/` new-project templates; `agent/` DeepSeek Harness overlay.
- `bin/` server entry and CLI, `sdk/` outside-agent client and Python run logger, `deploy/` nginx/systemd, `docs/`.

## Guidelines

- Follow the [Miraleaf Brand Charter](https://github.com/miraleaf/miraleaf/blob/main/CHARTER.md) when writing or translating product descriptions, documentation, and promotional copy.
- Keep the agent's write path reviewable: new agent tools must create proposals, comments or ontology changes — never write files directly.
- Server messages are bilingual `中文 / English`; the UI shows the half matching the user's language.
- Add a test for every bug fix and API change. Prefer testing through the HTTP API (`test/helpers.mjs`).
