# Project import and collaboration through MCP

Launch `node /absolute/path/to/bin/miraleaf-project-mcp.mjs` as a stdio server from a checkout with its dependencies installed. It forwards normal [SDK](SDK.md) tools and adds the local tools below. The extra tools use the signed-in person's existing project API permissions. They require this bridge on the client machine. No deployment or server-side model is required.

## Routine author review

Use `node sdk/miraleaf.mjs connect https://your-server.example --project PROJECT_ID` with a private `MIRALEAF_CONFIG` file. Grant `agent` for that project. Start `node bin/miraleaf-review-mcp.mjs` with the same config. This bridge requires a project-bound agent token and limits tools to manuscript reading, comments, requests, proposals and build diagnostics. It omits tools that can write a file directly on older servers. It rejects whole-file rewrites, missing rationales and offers for existing paths. Project-scoped credentials still carry their underlying SDK permissions if used outside this bridge.

Keep account and management credentials separate. A server upgrade is needed to enforce human review for every client including older clients and direct REST calls.

## Import an archive

1. In Account → Access tokens create a temporary personal token for **All projects** with **full** scope. It has broad account access. Keep it out of prompts, project files and command arguments. Use the MCP client's secret environment for `MIRALEAF_TOKEN`, set `MIRALEAF_URL` to the server address and `MIRALEAF_PROJECT_IMPORT_DIR` to a private folder containing the ZIP. Leave `MIRALEAF_PROJECT` unset. OAuth full access requires an existing project.
2. Call `project_import_preview` with `file` set to the base name. The bridge accepts one project and refuses symlinks, subpaths and skipped source files. It follows the normal importer for build leftovers. Check the server, email, main file, file count and SHA-256.
3. With the owner's approval call `project_import_zip` with `file`, `name`, `expected_email`, `sha256` and `confirm: true`. It checks the account before uploading and verifies every imported source hash and the owner. A retry reuses a matching same-title project. A different same-title project owned by that account stops the import. Check the dashboard after an interrupted upload.
4. Record the project ID, close the account connection and revoke the temporary token. Use a separate project-bound grant for further work.

## Work in one project

Only for project management, use `node sdk/miraleaf.mjs connect https://your-server.example --project PROJECT_ID --full` to authorize the owner in the browser. Set `MIRALEAF_CONFIG` to a new private file for this connection, both for the command and for the stdio server. Remove any account token and import directory from the environment. The browser shows the requested project. Check the signed-in account and selected permission before approval. A project-bound token still has the library access described in [SDK permissions](SDK.md#tokens).

| Task | Tools and checks |
|---|---|
| Read, change, review | Read with `project_overview` and `read_file`. Check `list_proposals`, propose each paragraph with `propose_edit` and inspect `get_diff`. Only a signed-in editor or owner decides in Review. |
| Save a version | Call `project_save_version` with a distinct `label`, then check `list_versions`. |
| Prepare to compile | Call `project_collaborators` for the main file, engine and fingerprint. An owner can use `project_settings` with `main`, `engine` or `enable_pdf_sharing: true`. Read the new fingerprint after changing files or settings. |
| Build locally | For reviewed sources, set `MIRALEAF_LOCAL_COMPILE=1` and put latexmk and TeX on PATH. Call `project_compile_local` with `fingerprint`, an optional `supplement` TeX path and `share: true` for a member preview. Allow time for two builds. The bridge uses desktop compile restrictions, disables shell escape and LuaLaTeX, checks source hashes and uploads only the main PDF after all requested builds succeed. Verify both statuses and `pdfCurrent`. A desktop connection can also use `compile_project`. |
| Invite | With the owner's approval for each address, call `project_invite_email` with `email`, `role: "editor"`, `language: "en"` or `"zh"` and optionally `days` (1–30, default 7). `mailed` means submitted for sending. Resending with `resend: true` invalidates the previous invitation. `project_invite` creates a reusable link and sends no email. |
| Verify | The recipient signs in and accepts in the browser, or uses `project_join` with their own unbound full connection. One mailed link can admit one new member, who may sign in under a different email. Check actual members and roles with `project_collaborators`. Confirm an edit or proposal from each intended editor. Owners can use `project_set_member_role` with `user_id`, `expected_email` and `role`. `project_revoke_invite` takes `invite_id` and leaves existing membership intact. |

Every new write tool requires `confirm: true`. It represents prior user approval. The client must check that approval for the target and action. With an agent grant the bridge offers only the usual SDK tools. The remote service enforces role and scope on every call.
