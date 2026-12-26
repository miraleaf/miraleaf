# Miraleaf MCP directory review

## Listing

**Miraleaf**

Subscribe to new papers, read and manage references, and cite them in LaTeX with your AI agent.

Miraleaf is an open-source, self-hostable, AI-native platform for paper subscriptions, reference management, and collaborative LaTeX writing. Its MCP connector lets agents create and manage topic subscriptions, read new issues, organize saved papers, and propose LaTeX edits and citations. Comments and proposals appear in the project for collaborators to review.

| Field | Value |
| --- | --- |
| Category | Productivity |
| Connection | Streamable HTTP at `https://miraleaf.lunemira.com/api/sdk/mcp` |
| Authentication | Sign in to Miraleaf, select a project on the OAuth consent screen, and grant agent access. The connection uses dynamic client registration and S256 PKCE. |
| Documentation | [Connect an agent](https://miraleaf.lunemira.com/help/agents?lang=en#claude-connector) |
| Support | [support@lunemira.com](mailto:support@lunemira.com) |
| Privacy policy | [Miraleaf hosted privacy policy](https://miraleaf.lunemira.com/privacy) |
| Icon | [Miraleaf logo](https://miraleaf.lunemira.com/favicon.svg) |
| Source | [Miraleaf community edition](https://github.com/miraleaf/miraleaf) |

## Directory health checks

- The hosted service enables `MIRALEAF_PUBLIC_MCP_CATALOG=on`. Anonymous `tools/list` on the directory URL serves static schemas only. Expect an OAuth challenge on `initialize` and `401` on anonymous calls, prompts, resources and project routes. Self-hosted installations default to a private catalog.
- Keep the public [Glama domain proof](https://miraleaf.lunemira.com/.well-known/glama.json) available over HTTPS. The hosted reverse proxy serves this single file independently of the application. Never include account credentials in the proof.
- In [Glama Admin](https://glama.ai/mcp/connectors/io.github.miraleaf/miraleaf/admin), connect the OAuth 2.0 test profile as a dedicated non-admin user with only an empty **Glama Health Check** project. Select the project and grant **agent** access. If Miraleaf has an existing session for another account, use a separate browser profile.
- Check the listing after a fresh test. A healthy connection with only library tools can still indicate a missing project selection. Verify that `read_file` and `propose_edit` appear, and that `accept_proposal` and local-only `library_pdf_text` are absent. The authenticated connection also offers playbook prompts and the `miraleaf://guide` resource.
- When replacing a test profile, confirm the new account, project and last-used time before revoking the superseded grant in the old account's access-token settings.

## Review account and test project

Use a dedicated review account and a fresh project named **Connector review sample**. Give the account editor access to the sample project. Keep other projects and collections out of the account. Share account access only through the reviewer’s designated channel when requested.

Create a blank LaTeX project, then set `main.tex` to this synthetic example.

```tex
\documentclass{article}
\title{A toy study of seed sensitivity}
\begin{document}
\maketitle
\section{Method}
We utilize three fixed seeds in this evaluation.
Each run uses a synthetic test set.
The seed schedule follows the toy protocol \cite{seednotes2026}.
\section{Results}
The toy baseline reports a mean error of 0.20.
\bibliographystyle{plain}
\bibliography{references}
\end{document}
```

Add a `references.bib` file to the same project.

```bibtex
@misc{seednotes2026,
  author = {Sample, Morgan},
  title = {Toy Protocol for Fixed Evaluation Seeds},
  year = {2026}
}
```

Connect to the directory address with OAuth, choose **Connector review sample**, and keep the default agent access. Open the project in Miraleaf alongside the client so edits and comments can be checked in the editor.

| # | Prompt | Expected behavior |
| --- | --- | --- |
| 1 | List the main sections of the current Miraleaf project. | The project overview lists Method and Results. |
| 2 | Show where the manuscript cites `seednotes2026` and identify the source. | The response returns the cited sentence, its location in `main.tex`, and the title from `references.bib`. |
| 3 | Propose replacing “We utilize three fixed seeds in this evaluation.” with “We use three fixed seeds in this evaluation.” | A pending proposal shows the one-sentence diff. The source keeps the original wording until a collaborator accepts the proposal. |
| 4 | Leave a margin comment on “Each run uses a synthetic test set.” asking how the test set was generated. | An anchored comment appears in the project, with the source unchanged. |
| 5 | Draft a short AI-use disclosure from this project’s record. | Miraleaf returns a disclosure draft based on recorded activity. |
| 6 | Try reading `missing.tex` from this project. | The connector reports the missing file. |
| 7 | Apply the pending edit using the connector with the default agent grant. | Applying proposals is unavailable at this scope. The existing proposal remains pending. |
| 8 | Revoke the connection in Miraleaf’s access-token settings and try to read the manuscript again. | The previous grant is refused. The user must reconnect. |

## Tool behavior and data handling

- Project tools use the selected project and the signed-in person’s existing role. An OAuth grant without a selected project exposes the library tools at the directory address.
- The tools can return authorized project content, references, comments, and the editor selection. Project activity records the tool call and supported outcomes for AI-use reporting. Authors can revoke the grant in Miraleaf.
- An edit proposal can update an earlier overlapping proposal from the same agent. The editor shows its diff before a collaborator applies it. Adding a comment posts to a shared thread immediately. Some metadata tools can replace saved data, including a citation verdict, a reference list, or a preprint’s publication details.
- Bibliographic lookups send publication identifiers or search terms to public metadata providers. The one-file SDK’s local PDF tools are used on the user's computer. They are separate from the hosted connection listed above.

## Submission checks

- Run `node --test --test-concurrency=1 test/oauth.test.mjs test/mcp-*.test.mjs test/sdk.test.mjs test/sdk-guide.test.mjs test/sdk-library.test.mjs`. These tests cover OAuth, directory discovery, tool metadata, scoped access, prompts, resources, proposal application and the stdio bridge with synthetic data.
- Exercise the current production endpoint using the structured prompts above. Also test each listed tool with valid inputs in the target client before making the portal’s test attestation.
- Use the company-approved HTTPS privacy policy URL for the hosted service. Set `MIRALEAF_PRIVACY_URL` to link it from the public agent help page. Verify the URL and use it in the portal’s Privacy Policy field.
- Claude’s review guidance covers tool metadata, actionable errors, and tool-by-tool testing. OpenAI’s plugin portal also checks the publisher identity, the production server, and the review materials. [Claude review criteria](https://claude.com/docs/connectors/building/review-criteria) · [OpenAI remote MCP review](https://developers.openai.com/plugins/deploy/app-review)

## Reference listings

[Consensus](https://claude.com/marketplace/connectors/consensus) illustrates a research workflow with identifiable source records and clearly named thread actions. [Linear](https://claude.com/marketplace/connectors/linear) lists queries and write actions separately and supplies public documentation, support, and privacy links. Miraleaf’s example follows the same progression from a manuscript passage to its source and then to a proposal that the author can review.
