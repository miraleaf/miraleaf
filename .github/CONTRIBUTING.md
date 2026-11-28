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
```

Tests need `latexmk` and a TeX Live with `booktabs`, `pgfplots` and `synctex` (they drive the desktop app's local compiler, `desktop/compiler.mjs`; the server itself has no TeX). The agent tests use `test/mock-llm.mjs`, a scripted DeepSeek Messages API; the DeepSeek Harness test runs when Node ≥ 24.9.

## Layout

- `lib/` server modules (see docs/ARCHITECTURE.md), `shared/` pure logic used by server and browser.
- `web/src/` React UI; `templates/` new-project templates; `agent/` DeepSeek Harness overlay.
- `bin/` server entry and CLI, `sdk/` outside-agent client and Python run logger, `deploy/` nginx/systemd, `docs/`.

## Guidelines

- Keep the agent's write path reviewable: new agent tools must create proposals, comments or ontology changes — never write files directly.
- Server messages are bilingual `中文 / English`; the UI shows the half matching the user's language.
- Add a test for every bug fix and API change. Prefer testing through the HTTP API (`test/helpers.mjs`).
