# Desktop app: LaTeX on your own computer

Miraleaf splits the work in two:

| On the server (miraleaf.lunemira.com or self-hosted) | In the desktop app (macOS / Windows) |
|---|---|
| accounts, projects, files, Yjs collaboration | `latexmk` / pdfLaTeX / XeLaTeX / LuaLaTeX |
| comments, proposals, history, ontology | the PDF you look at, with SyncTeX data |
| the latest PDF shared with the project | uploading that PDF after a successful compile |
| the DeepSeek agent | SyncTeX both ways |
| build summaries (status, issues, log tail) | TikZ / algorithm snippets of the Visual view |

## Download

Get the macOS or Windows installer from the [Miraleaf download page](https://miraleaf.lunemira.com/download/). It lists the version and SHA-256 for each build. On [GitHub Releases](https://github.com/miraleaf/miraleaf/releases), look for a tag starting with `desktop-v`. Self-hosters can set `MIRALEAF_DESKTOP_DOWNLOAD_URL` to choose where the download button leads.

| | File |
|---|---|
| macOS, Apple silicon | `Miraleaf-<version>-mac-arm64.dmg` |
| macOS, Intel | `Miraleaf-<version>-mac-x64.dmg` |
| Windows, x64 | `Miraleaf-<version>-win-x64.exe` |
| Windows, ARM | `Miraleaf-<version>-win-arm64.exe` |

Check the release notes for signing details. On macOS, open the disk image and drag Miraleaf to Applications. On Windows, run the installer for your processor. Verify the SHA-256 on the download page before installing. To build locally, see *Develop and package* below.

On first start the app asks for the server's address (*Server and TeX settings…*, ⌘, or Ctrl+,): your own instance's, or the hosted service's, which it offers. It then finds the TeX on the computer, or installs TinyTeX for you (below).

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

The desktop app is an Electron shell (`desktop/`). It opens the configured server's web UI in a locked-down window and adds one bridge, `window.miraleafDesktop` (`desktop/preload.cjs`). The main process answers bridge calls only from pages of the configured server.

Compiling (`web/src/desktop.js`):

1. `GET /api/projects/:id/manifest` — path and SHA-1 of every file (text files from the live Yjs document).
2. The app compares it with the manifest of its local build directory and asks only for changed files (`/files/:id/raw`).
3. `latexmk` runs locally (`desktop/compiler.mjs`) with TeX's sandbox: `shell_escape=f`, `openin_any=p`, `openout_any=p` — project files come from co-authors.
4. `POST /api/projects/:id/builds` stores the summary for this user; the agent reads compile errors from it.

The PDF and snippets are served to the page through the `miraleaf-build://` scheme straight from the build directory. Build directories live in the app's data folder (`~/Library/Application Support/Miraleaf/builds`, `%APPDATA%\Miraleaf\builds`), one per server and project.

When the agent calls `compile_project`, the server sends `compile.request` to that user's open project tabs; the desktop app compiles and answers with its report. A browser-only user gets a message that a desktop app is needed.

## Library PDFs

The app also keeps the PDFs of library items (papers saved with the browser clipper or in the Library): downloaded from where the item says it comes from, or imported from a file, into a content-addressed store in the data folder or in a folder the user chooses — a folder synced by iCloud Drive, Dropbox, OneDrive or 坚果云 syncs them between computers — and optionally mirrored to a WebDAV server. They are read in the Library's reader through the `miraleaf-library://` scheme and never uploaded to the Miraleaf server. See [LIBRARY.md](LIBRARY.md).

## TeX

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

Push a tag named `desktop-v<version>` to stage the Windows installers in a draft release. Windows signing uses `WIN_CERT_P12_BASE64` and `WIN_CERT_PASSWORD` when configured. For macOS, distribute the matching archives through Xcode with Developer ID signing and notarization. Validate the stapled apps and attach both disk images to the draft. Verify the version, architecture and checksums of all four installers before publishing. Manual workflow artifacts are for testing only.

## Upgrading from Superleaf

The app was called Superleaf before 2026-11-23. A new version installs over it (same app id), keeps using its data folder (settings, TinyTeX, the PDF library) and its TinyTeX. On macOS the system's secret store is keyed by the app's name, so the app signs in to the server once more and asks again for a WebDAV password it had stored.
