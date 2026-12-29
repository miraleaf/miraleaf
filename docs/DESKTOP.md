# Desktop app: LaTeX on your own computer

Miraleaf splits the work in two:

| On the server (miraleaf.org or self-hosted) | In the desktop app (macOS / Windows / Linux) |
|---|---|
| accounts, projects, files, Yjs collaboration | `latexmk` / pdfLaTeX / XeLaTeX / LuaLaTeX |
| comments, proposals, history, ontology | the PDF you look at, with SyncTeX data |
| the latest PDF shared with the project | uploading that PDF after a successful compile |
| the DeepSeek agent | SyncTeX both ways |
| build summaries (status, issues, log tail) | TikZ / algorithm snippets of the Visual view |

## Staying signed in

On the same computer, use the same OS account, desktop profile and server address. Windows in that profile share a persistent session. Closing the app or restarting the computer keeps the session. Opening the app or using it in the foreground renews the 365-day inactivity window at most once a day. Sign out before handing a shared computer to someone else.

The desktop app needs to reach the server to open the workspace. It retries a short outage during startup. If a project disconnects, leave its window open while it reconnects. Pending edits stay in memory during a disconnect. After a sign-out you must return to the original account to resume those edits.

## Download

Get your installer from the [Miraleaf download page](https://miraleaf.org/download/). It lists the version and SHA-256 for each build. On [GitHub Releases](https://github.com/miraleaf/miraleaf/releases), look for a tag starting with `desktop-v`. Self-hosters can set `MIRALEAF_DESKTOP_DOWNLOAD_URL` to choose where the download button leads.

| | File |
|---|---|
| macOS, Apple silicon | `Miraleaf-<version>-mac-arm64.dmg` |
| macOS, Intel | `Miraleaf-<version>-mac-x64.dmg` |
| Windows, x64 | `Miraleaf-<version>-win-x64.exe` |
| Windows, ARM | `Miraleaf-<version>-win-arm64.exe` |
| Linux, x64 | `Miraleaf-<version>-linux-x86_64.AppImage` |
| Linux, ARM64 | `Miraleaf-<version>-linux-arm64.AppImage` |

Check the release notes for signing details. On macOS, open the disk image and drag Miraleaf to Applications. On Windows, run the installer for your processor. On Linux, make the AppImage executable in its file properties or with `chmod +x filename.AppImage`, then open it. Verify the SHA-256 on the download page before installing. To build locally, see *Develop and package* below.

On first start the app asks for the server's address (*Server and TeX settings…*, ⌘, or Ctrl+,): your own instance's, or the hosted service's, which it offers. It then finds the TeX on the computer, or installs TinyTeX for you (below).

## Read and write side by side

Use **File → New Window** (⌘N on macOS, Ctrl+N on Windows and Linux) for a separate workspace, or **File → Open Library in New Window** (⌘⇧N or Ctrl+Shift+N) to find a paper while writing. Move the windows to separate displays or tile them side by side. ⌘W or Ctrl+W closes just the active window.

With the updated web interface, select **Library** in the project toolbar or **Read** beside an item in **Refs** to open it separately. In the PDF reader, the window button opens your projects. You can also hold ⌘ or Ctrl while clicking a navigation tab, project name or the reading button in the library list.

Windows share the server, signed-in account, local PDF library and TeX installation. Signing out affects all windows. Each window keeps its own navigation, drafts and CLI folder grants. A document opened in two windows still uses live collaboration.

## Restart to update

Release builds check for updates on launch and every four hours. Downloads run in the background. Once the update is ready, **Restart to update** appears in the toolbar. Hover to see the version and who would benefit from updating. Select the arrow beside the button to read the fixes. Press Escape or click outside to close the list and keep working. An ordinary quit does not request installation.

Click the button to install and reopen Miraleaf. Wait for project sync and compilation to finish first. If you have an unsaved library, subscription or writing draft, you can cancel the restart to save it. Restart closes all windows. After the upgrade, the app reopens only the workspace that requested the restart on the same server. It does not restore unsent messages or selections.

The server must serve the updated web interface. If you use 0.1.5 or earlier, quit Miraleaf and install [0.1.6](https://github.com/miraleaf/miraleaf/releases/tag/desktop-v0.1.6) or a newer version manually once. On a server with the download mirror, they show **Get update** when a newer build for the platform is available. Browsers have no desktop update prompt.

## Native chat in the Agent sidebar

1. Open a paper you can edit. Choose **Manage assistants** at the top of the **Agent** sidebar. Add an assistant, drag it into place or use the arrows, then click **Done**. **Reset layout** restores Project, Codex, Claude and Gemini. The layout belongs to your account on this computer. Removing a shortcut ends that assistant’s access in the current window and keeps drafts, installed apps and API keys.
2. For a local CLI, install and sign in to [Codex](https://developers.openai.com/codex/cli/), [Claude Code](https://code.claude.com/docs/en/setup), [Gemini CLI](https://geminicli.com/docs/get-started/installation/), [Qwen Code](https://qwenlm.github.io/qwen-code-docs/) or [Kimi Code v2](https://www.kimi.com/code/docs/en/kimi-code-cli/). Use **Detect CLIs again** after installation. For DeepSeek, Qwen, Kimi, Doubao, GLM, MiniMax or Hunyuan, use **Configure API key**. Choose a model with streaming and tool calling enabled in your provider account. Doubao requires your model or endpoint ID.
3. Select the assistant. **Ask AI** on a Visual selection uses the same assistant. **Add folder** shares experiment data for this project. Try “Check the results paragraph against trial.csv. Cite the rows you used and propose corrections.” Check the program or provider, project and folders in the native dialog. Your provider may receive the conversation, manuscript and experiment data and bill your account. Choose only trusted programs and data you can share.
4. Follow tool activity in the panel. Review, accept or reject edits in the paper or the Review panel. A new text file starts empty until its proposed contents are accepted. **Stop** ends the current run. Proposals already submitted remain available.

API keys are entered in a separate local window. The desktop sends them to the selected provider’s fixed HTTPS endpoint. The project page and Miraleaf server never receive these keys. They are scoped to the server, account and provider. Keys stay in memory by default. When system encryption is available you can opt into encrypted storage on this computer. Use **Delete key** in the same settings window to revoke local access. Changing credentials ends the previous provider session.

Each assistant reads the live project through a temporary MCP connection. An allowlist limits it to manuscript and evidence lookup, proposals and new text file drafts. The desktop keeps the login cookie and CSRF token. Each native session gets a temporary working directory and loopback connection. The connector refuses idle requests. It creates no persistent Miraleaf access token. These turns do not use the Miraleaf server model or its task queue. Editors need both the updated desktop app and server. Browser users can still use **Connect an agent** for [external MCP setup](SDK.md).

The local MCP tools list folders and read regular UTF-8 text files (including CSV, JSON and logs) in chunks. They skip dotfiles and symbolic links, reject paths outside selected directories and provide no local write operations. These restrictions apply to Miraleaf's tools. Installed programs run with your OS account and can have their own settings, logs and retention policies. The CLI starts in a private temporary workspace with built-in file and shell tools disabled. The app uses Codex App Server, Claude Agent SDK and ACP for Gemini CLI, Qwen Code and Kimi Code. API assistants use the same restricted MCP tools through the desktop app.

Each provider keeps its own draft and conversation. The app remembers the selected assistant by project and user. Each turn passes the current selection. Follow-ups reuse the live provider session. When a fresh process is needed the editor can supply up to 12 completed messages from the current conversation. The app asks for confirmation per turn by default. Check the native permission box to allow follow-ups for this window, account, project, assistant configuration and set of folders. **End access** closes the session and keeps the visible history. **Clear chat** also clears that assistant’s history and draft.

The session ends after 15 idle minutes. A new turn then requires confirmation. Adding or removing a folder resets all provider sessions. Removing a folder also keeps earlier messages out of future prompts. Leaving or reloading the project clears the local conversations and folder choices.

For local testing, run `npm run build` and then `node test/desktop-assistants-smoke.mjs` to exercise the sidebar, settings and proposed edits with a simulated provider. The optional `MIRALEAF_LIVE_CODEX=1 node test/desktop-writing-codex-live.mjs` test uses a signed-in Codex account and local TeX. It spends real account quota on two turns using a synthetic multi-file paper and CSV. It automates the folder picker and consent dialog, checks both proposals before accepting them in the sidebar, then compiles the result.

## Mobile captures

The **Mobile captures** section in desktop settings lists the types this computer can process for a signed-in iOS device. Use the same account and server, leave the desktop running, and enable automatic processing on the phone. Original files and results travel through an encrypted queue. The desktop uses local MCP tools for OCR and speech recognition. The phone displays the returned LaTeX or timestamped notes in the original capture. See [tool requirements and retention](SDK.md#automatic-processing) for setup and cleanup.

For a note in the library, open **Organize on this device → Meeting minutes**. Use **Original** to review an extract in context and **Edit** to correct the Markdown. The PDF button opens the system print dialog. Use its PDF option to keep a typeset copy without the app controls or the original transcript. Applying a draft updates the editor. Save the note to sync it. For existing structured minutes use **Read meeting minutes**.

## Check a build while editing

Choose **Split** in Visual or Source to keep the PDF beside the document. Drag the divider to resize it. Narrow windows fall back to one view. The preview remembers the page, position within the page, and zoom on this device for each account and project. Enter a page number to jump, or choose fit to follow the width of the pane.

On first use, open the TeX setup row to select an existing installation or confirm installation and compilation. You can cancel the queued build and keep writing. If a build fails, check the first error and rebuild. An older PDF stays visible with a warning when no new PDF was produced. **Compare previous** switches between the latest two available local outputs at the same reading position.

In **Review**, focus an Agent change and press Alt+Enter to accept it or Alt+Backspace to reject it. Check the highlighted numbers, equations and references. Select up to 12 independent suggestions together, or choose a linked task. A conflict blocks the whole selection. Review comment replies and whole-file offers separately. **Undo** can reopen the latest eligible acceptance in this window for up to ten minutes, while the server still holds it and the affected files and proposals remain unchanged.

**Accept & verify** starts a local build after a successful acceptance. You can also choose **Build & verify** after accepting. The result checks the build against the current source. Use **Locate first edit** with SyncTeX and inspect the layout yourself. A browser can display a new shared PDF when a member builds and shares it.

## Sharing the PDF

After a successful compile the app uploads the PDF, and the project keeps the latest one. It is a preview for members who open the project in a plain browser, which cannot compile: they see it in the PDF tab with who built it and how long ago, and a "source changed" mark once the project has been edited since. The desktop app never shows the shared PDF; it always shows the one it compiled itself.

- An upload is skipped when the project already holds a PDF of exactly the same source (same main file, engine and file hashes).
- Only editors and owners publish; viewers can read the shared PDF.
- SyncTeX works on your own build only; the shared PDF is view and download.
- The owner can turn sharing off in the Share dialog. That deletes the shared PDF and the app stops uploading.
- The uploaded copy is compressed with Ghostscript when the machine has it (MacTeX, TeX Live and TinyTeX on Windows, and MiKTeX ship it; TinyTeX on macOS and Linux does not). Text and line art stay vector, fonts stay embedded, links and the outline are kept; images above 450 dpi are resampled to 300 dpi and no lossy codec is introduced. The compressed copy is used only if it is at least 10 % smaller, and any Ghostscript failure falls back to the original. Your local PDF and its SyncTeX data are never modified. It can be switched off in the app's settings.
- Downloading the shared PDF in a browser shows a reminder: whose build it is, that it is the compressed copy (with both sizes) when it is, and that the source changed since when it has.
- Limit: 32 MB per PDF. One PDF is kept per project, in the same content-addressed store as the files.

The server therefore needs no TeX at all (the Docker image dropped TeX Live), and compile load scales with the number of users' laptops instead of the server.

## How it works

The desktop app is an Electron shell (`desktop/`). One process handles each profile. Only the top-level page from the configured server in a workspace window can use `window.miraleafDesktop` (`desktop/preload.cjs`). Ordinary popups such as raw files and build logs have no desktop bridge.

Compiling (`web/src/desktop.js`):

1. `GET /api/projects/:id/manifest` — path and SHA-1 of every file (text files from the live Yjs document).
2. The app compares it with the manifest of its local build directory and asks only for changed files (`/files/:id/raw`).
3. `latexmk` runs locally (`desktop/compiler.mjs`) with TeX's sandbox: `shell_escape=f`, `openin_any=p`, `openout_any=p` — project files come from co-authors.
4. `POST /api/projects/:id/builds` stores the summary and the manifest fingerprint for this user. A failed or partial build shows **Ask AI for a fix** in the issues bar. Only clicking it sends a repair request. A changed project needs a fresh build before you can request a fix.

The PDF and snippets are served to the page through the `miraleaf-build://` scheme straight from the build directory. Build directories live in the app's data folder (`~/Library/Application Support/Miraleaf/builds`, `%APPDATA%\Miraleaf\builds`), one per server and project.

When the agent calls `compile_project`, the server sends `compile.request` to that user's open project tabs. One window per desktop profile handles the request. Sibling windows on the same project can display the resulting local PDF. A browser-only user gets a message that a desktop app is needed.

## Library PDFs

The app also keeps the PDFs of library items (papers saved with the browser clipper or in the Library): downloaded from where the item says it comes from, or imported from a file, into a content-addressed store in the data folder or in a folder the user chooses — a folder synced by iCloud Drive, Dropbox, OneDrive or 坚果云 syncs them between computers — and optionally mirrored to a WebDAV server. They are read in the Library's reader through the `miraleaf-library://` scheme and never uploaded to the Miraleaf server. See [LIBRARY.md](LIBRARY.md).

## TeX

Click **Compile** to use an existing TeX installation. If TeX is missing, the desktop app asks once before downloading TinyTeX (about 100 MB). Choose **Install and compile** and keep writing. The current project compiles automatically when setup finishes. You can cancel or resume the automatic build while setup continues. Leaving the project cancels its pending build. On older desktop versions, open **TeX settings** from the project and choose **Install TinyTeX**. The project checks for completion while it stays open.

Only the local settings page or an explicit native confirmation can start a download. Opening a project, reading a previous build report and receiving an agent request never trigger setup. Concurrent windows share the same installation.

At start the app looks for `pdflatex` in, in order: its own TinyTeX, `PATH`, `/Library/TeX/texbin` and `/usr/local/texlive/*` (macOS), `C:\texlive\*`, MiKTeX and TinyTeX folders (Windows). A folder can also be chosen by hand in *Settings* (⌘, / Ctrl+,).

If nothing is found, *Install TinyTeX* sets up TeX Live's minimal profile (TinyTeX-1, ~100 packages incl. `latexmk`, about 250 MB on disk) in the app's data folder. It first downloads the ready-made bundle from `rstudio/tinytex-releases` on GitHub. When that download fails, or over 20 seconds brings less than 50 kB/s — GitHub is blocked or throttled to a trickle on some networks, mainland China without a proxy among them — the same packages are installed with TeX Live's own installer from the CTAN mirror that `mirror.ctan.org` redirects to (a portable install: no shortcuts, no registry entries). Either way `synctex`, `preview` and `grfext` are then added with `tlmgr` (PDF ↔ source jumps and Visual-view fragments need them; an install from an earlier version gets them at the next start). Nothing is written outside that folder: no `tlmgr path add`, so no links in `/usr/local/bin` and no change to the user's `PATH`. On Windows, when the data folder's path has non-ASCII characters (a Chinese user name), TinyTeX goes to `%ProgramData%\Miraleaf` instead: TeX Live cannot run from such a path. With that TinyTeX, a compile that fails on a missing `.sty`/`.cls` runs `tlmgr install` for the providing package and retries, up to five times (LaTeX names one missing file per run). While it does, the Compile button (and the *Build* button of a marked-up manuscript) says what it is waiting for — "Finding packages…", then "Installing fandol 5/5" as tlmgr starts on each package, with the whole batch in the tooltip — because a first compile of a Chinese paper fetches fonts for minutes. MiKTeX installs missing packages on its own. Without a usable `latexmk` (MiKTeX without Perl) the app runs engine → BibTeX/Biber → engine ×2 itself.

*Allow shell-escape* (off by default) is needed for `minted` and similar; enable it only when you trust everyone who edits your projects.

**What a project's files can do on this computer.** A compile runs TeX on files that collaborators wrote, so the app keeps them to the project: `\write18` off, TeX's paranoid file access (nothing outside the build folder is read or written), latexmk without rc files (`-norc`), file names and the main file held to the server's rules (no leading `-` or `.`, no `..`), and the marked build's flattening reading only files inside its build folder. LuaLaTeX is the exception TeX itself cannot close: `\directlua` has Lua's file functions, which none of those settings restrict (and `--safer`, which would, stops every LuaLaTeX document). So a project that compiles with LuaLaTeX — its engine, a `% !TEX program = lualatex` line, or `luacode` / `luatexja` — is compiled only after the app asks, once per project and server, whether you trust its authors (Cancel is the default; the answer is kept in the app's data folder, and only that dialog sets it). The Visual view's layout measurement never asks: for an untrusted LuaLaTeX project it lays the page out from presets.

The window grants a page no permissions beyond writing to the clipboard, the local project scan's folder access and full screen, and only for the configured server; frames and pop-ups are held to the same navigation rules. The page cannot read the local Zotero library without a dialog in the app, and a stored WebDAV password is only sent to the address it was saved for. Library PDFs are not downloaded from this computer's own or local-network addresses.

## Develop and package

```bash
cd desktop
npm ci
MIRALEAF_SERVER=http://localhost:3000 npm start      # against `npm start` / `npm run dev` in the repo root
npm run dist:mac                                      # dist/Miraleaf-<version>-mac-<arch>.dmg
npm run dist:mac:local -- arm64                     # ad-hoc test DMG in dist/local, no mount required (also x64)
npm run dist:win                                      # dist/Miraleaf-<version>-win-<arch>.exe (run on Windows)
```

`MIRALEAF_DESKTOP_DATA=<dir>` uses a separate profile. `scripts/stage.mjs` copies `desktop/` and `shared/` into `build/app` so the package carries no server dependencies.

The app is built on Electron 45: macOS 13 or newer, 64-bit Windows 10 or newer. `npm install` no longer downloads Electron itself; the first `npm start` does, and a script that launches `node_modules/electron/dist` directly needs `npx install-electron --no` once. The build uses Node 24 and pins electron-builder to 27.0.0-alpha.17. This pre-release avoids the legacy glob dependency in the v26 packaging tools. Use `npm ci` to reproduce the tested dependency tree. Check `npm ls --all` and `npm audit` in this directory before changing the lockfile. Version 27 keeps macOS signing options under `mac.sign`.

The app icon is in `desktop/resources`: `icon.svg` (the site's logo), `icon.png` (1024 px, used for Windows and Linux; `rsvg-convert -w 1024 -h 1024 icon.svg -o icon.png`) and `icon.icns` (macOS, the same artwork on an 824 px tile).

Push a tag named `desktop-v<version>` to stage the Windows installers in a draft release. Windows signing uses `WIN_CERT_P12_BASE64` and `WIN_CERT_PASSWORD` when configured. For macOS, distribute the matching archives through Xcode with Developer ID signing and notarization. Validate the stapled apps and attach both disk images to the draft. Verify the version, architecture and checksums of the installers before publishing.

The desktop workflow builds and tests Linux AppImages on Ubuntu x64 and ARM64. Publish both tested AppImages with the corresponding release.

### Publishing updates

The update feed is built into release packages independently of the server chosen at sign-in. The default is `https://miraleaf.org/download/` in `desktop/scripts/build-config.mjs`. Local builds without an update signing key skip update checks. A downstream distributor should change the feed address and use its own release key.

Write the update once in [CHANGELOG.md](../CHANGELOG.md) under `## Desktop v<version> · YYYY-MM-DD`, using the version in `desktop/package.json`. Start with one sentence about who should update and any server requirements. Follow it with a short `- ` list of symptoms and fixes. Repeat under `### 中文`. Put packaging details under a separate heading such as `### Downloads`. Run `node --test test/desktop-updates.test.mjs` from the repository root to check both languages.

The build and download page publisher extract that exact version automatically. Use the same changelog for both. Clients that only report the version can read matching notes from the server's download mirror. The notes are display-only plain text. Missing or mismatched notes leave the update action available.

1. Generate an Ed25519 key once with `npm run update:key -- --out /secure/path/outside/the/repository.pem` from `desktop/`. Back it up securely. Use the same private PEM file for every release on a channel. Point `ELECTRON_BUILDER_UPDATE_SIGN_KEY_FILE` at it for local builds. For the release workflow, store its single-line base64 encoding in the GitHub Actions secret `ELECTRON_BUILDER_UPDATE_SIGN_KEY`. Only the public key travels with the app.
   For local signing, set the Actions variable `MIRALEAF_UPDATE_PUBLIC_KEY` to the public PEM instead of sending the private key to CI. The workflow embeds it in the applications and stages unsigned manifests. Verify the installers, then use `npm run update:sign -- <manifest> --rehash` with the matching private key locally for each platform. Replace the draft manifests with their signed copies before publishing.
2. Increment the desktop version and build the installers. Builds with a private key sign the update manifests directly. Include the Windows installers and `latest.yml`, the AppImages and `latest-linux.yml` / `latest-linux-arm64.yml`, and both macOS installer images and ZIPs with `latest-mac.yml`. Preserve the exact filenames, including `x86_64` on Linux. The ZIPs must contain the final Developer ID signed and notarized apps. If Xcode changes the apps after packaging, recreate the ZIPs with `ditto -c -k --keepParent` and run `npm run update:sign -- dist/latest-mac.yml --rehash` with the release key and final files in place.
3. Attach the files to the same desktop release, including both Linux manifests alongside the AppImages. Check the signed manifests and file URLs on the public mirror, then test the upgrade from the previous signed release on each platform. The existing `manifest.json` supplies manual downloads and release notes. Automatic installation uses the platform update manifests.

## Upgrading from Superleaf

The app was called Superleaf before 2026-11-23. A new version installs over it (same app id), keeps using its data folder (settings, TinyTeX, the PDF library) and its TinyTeX. On macOS the system's secret store is keyed by the app's name, so the app signs in to the server once more and asks again for a WebDAV password it had stored.
