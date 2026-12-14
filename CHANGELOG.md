# Changelog

## Community edition, first public release

The first release of this repository. Everything Miraleaf does is here, with no limits; see the [README](README.md) for what that is.

- **Try the editor** at `/demo` without an account. Edit a sample table, paragraph or formula, see which LaTeX lines changed and download the file. Reload to start over.
- **Bring a paper** by [uploading a zip](docs/EXPORT.md#bringing-a-project-in-zip). Review agent proposals on the page and [export the record of AI use](docs/SDK.md#the-process-record-and-the-pages-made-from-it).

- **Server and web app** (`npm start` or the Docker image): collaborative LaTeX with a Visual view edited in place, comments and proposals, suggesting mode, history, the library and its browser clipper, submission checks, revision rounds and the Word export, the evidence graph, review rounds by an AI panel, and the tool layer for outside agents (MCP over HTTP with OAuth or a token, the one-file SDK).
- **Desktop app 0.1.4** (macOS, Windows): compiles on the author's own computer with its TeX or TinyTeX, SyncTeX, marked-up manuscripts, the PDF shared with the project, library PDFs kept on the computer. Installers are on the [releases page](https://github.com/miraleaf/miraleaf/releases).
- **iOS app** (`ios/`, SwiftUI): the paper drawn and edited live on a phone. It is not on the App Store; build it with Xcode (docs/IOS.md).

Licence: AGPL-3.0-only; the client files in `sdk/` are under MIT. Contributions are made under the [CLA](.github/CLA.md).
