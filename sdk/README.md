# miraleaf-sdk

Work on a [Miraleaf](https://miraleaf.lunemira.com) project from outside: read the paper, search it, comment, propose edits and look at what is pending — and on the library of saved papers: search it (also inside the PDFs on this computer), cite, tag, link, read the citation network. One file, no dependencies, Node 18.3 or newer: a library, a command line and a stdio MCP server. Reading PDFs uses `pdfjs-dist` if it is installed beside the file, else `pdftotext`.

An edit is a proposal that a person accepts or rejects in Miraleaf; the call answers with the change as a git diff.

```js
import { Miraleaf } from './miraleaf.mjs'

const paper = new Miraleaf({ url: 'https://miraleaf.lunemira.com', token: process.env.MIRALEAF_TOKEN }).project('<project-id>')
const edit = await paper.edit('sections/method.tex', {
  edits: [{ oldText: 'the decoder is discarded', newText: 'we discard the decoder' }],
  rationale: 'Active voice.',
})
console.log(edit.diff)        // diff --git a/sections/method.tex b/sections/method.tex …
```

```bash
export MIRALEAF_URL=https://miraleaf.lunemira.com MIRALEAF_TOKEN=ml_… MIRALEAF_PROJECT=<project-id>
node miraleaf.mjs --help
node miraleaf.mjs read sections/method.tex
node miraleaf.mjs diff                # everything proposed and not yet accepted
node miraleaf.mjs library search cosine margin
node miraleaf.mjs cite <item-id> --in sections/method.tex --after "the support set"
node miraleaf.mjs requests --wait 600 # what the user asked "the agent" in Miraleaf (a server without a model hands it to you)
node miraleaf.mjs mcp                 # stdio MCP server for Claude Code, Codex, …
```

The token comes from Account → Access tokens, scope `agent` (read, comment, propose) or `full` (also accept and reject). MCP clients that open an address need no install at all: `https://<server>/api/sdk/projects/<project-id>/mcp` with an `Authorization: Bearer` header.

Everything else — the tools, the diff format, the HTTP API, connecting Claude Code and Codex — is in [docs/SDK.md](../docs/SDK.md).

The files in this folder are under the MIT licence ([LICENSE](LICENSE)), unlike the rest of Miraleaf: put them beside your own code.
