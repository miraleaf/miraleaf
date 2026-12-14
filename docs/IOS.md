# The iOS app

A native app for iPhone and iPad (`ios/`, SwiftUI, iOS 18 and later): one's projects and library on the phone, the paper read and edited there, the agent asked, comments and proposals answered. It talks to the same server as the web app and the desktop app, so what is done on one device shows on the others. It is drawn by the phone, not by a web view.

## What it does

It is the client on a phone: the same type (Instrument Sans for the interface, Instrument Serif for titles, the Visual page's Computer Modern for the paper), the same colours, buttons, chips and icons (lucide), the same names for things, and a project laid out as the client lays it out — the page in the middle in one of the client's modes, its panels on a rail.

- **Sign in / sign up** against the hosted service or a server whose address is entered (https; plain http for a local one), with the mailed code where the server asks for one. The session is the web app's cookie session.
- **Projects**: the list follows `/events/me` (a project made or joined elsewhere appears). A new project is made from the client's template gallery, by group, each template with its first page (templates written in Chinese in the Chinese interface only).
- **Visual**: the paper as one column of blocks without pages — title, numbered headings, paragraphs with formulas, lists, display equations, tables, figures, footnotes, the reference list — numbered as the Visual view numbers them. Tap a block: *Edit* (its source, where it stands, typed into the file's live document letter by letter — nothing to save, *Done* leaves it; the source's line breaks kept), *Zoom*, *Comment*, *Ask AI*; a long press offers the same; a double tap edits a paragraph, a list item or a table cell at once.
- **Source**: the project's files; a text file opens as the live document the web's source editor shows — what is typed goes out letter by letter, what others type comes in under the caret, their carets stand in their colours with their names — and a picture opens to be zoomed.
- **PDF**: the PDF the desktop app last shared with the project. The phone does not compile.
- **The rail** (Agent, Review, Comments, Refs, Graph, Reviewer, Submit, History), each a sheet over the page that leaves the page usable at half height: the agent's conversation with its tool calls; proposals to accept or reject; comment threads to answer, resolve or hand to the agent; the entries of the .bib files with what they lack and how often they are cited (a tap copies `\cite{key}`); claims, runs and what the graph's check finds; review rounds to start and read; the Submit panel's counts and findings; saved versions (save one, restore one) and the project's activity.
- **Share** (the menu): members and, for the owner, an invitation link.
- **Library**: collections and their items; a link, arXiv id or DOI pasted in is filed by the server; a paper's PDF is fetched from where it is published and kept on the device (PDFs never go to the server, as on the desktop). The address is the item's, which a member of a shared collection can write, so it is fetched under the desktop store's rules: https only, a host on the public internet (not the phone, not the network it is on) at every redirect too, 200 MB at most, and it has to be a PDF.
- **Account**: who is signed in, the server, the month's AI use. A deployment can put a section of its own here (`Core/Slots.swift`, filled by what is in `ios/Miraleaf/Hosted/`, which the community edition does not have). The hosted service's section sells its plans on the hosted service only: on a server whose address was entered it is the plain plan line, and no purchase is made, restored or reported there.

## Room and gestures

A phone's screen is small and a page holds much, so the page gets the screen and the hand does the rest:

- **Pinch on the Visual page** changes how large the paper is read, from 70% to 200%; the text flows again at the new size (nothing to scroll sideways) and one stays where one was reading. The menu has *Larger*, *Smaller* and *Actual size* for one hand. The size is kept.
- **Figures, tables and formulas** open over the whole screen (*Zoom*, or a double tap): shown whole, then pinched up to eight times, moved about, and zoomed in on a spot and back with a double tap. A table wider than the screen is seen whole there.
- **In a PDF** (the project's, a paper of the library): pinch up to eight times the fitted page, double tap to zoom in on that spot and back out, a single tap to hide every bar and the status bar, and again to bring them back. The page number shows at the foot.
- **The rail steps aside** while one reads down the Visual page and returns when one turns back up; a panel opens at half height with the page still live above it, or full height.
- Pinch in the source editor changes the size of its type; pull down refreshes; the edge swipe goes back.

## Staying in step with the web app and the desktop app

One server holds everything, and every client shows what it holds:

- **What happens in a project** (files, comments, proposals, the agent, versions, review rounds, the shared PDF) is told on the project's event socket, which the app keeps open; the project list has its own (`/events/me`). A panel that is open reads again when an event touches what it shows.
- **The text of the files** travels as it does between two browsers: the app is one more editor on each text file's collaboration socket (`/collab/<file>`, the Yjs document the web's source editor keeps; up to 48 files of a project). Every letter typed elsewhere arrives as it is typed, and the Visual page is drawn from it a moment later (120 ms after the last letter); what is typed on the phone goes out at once, in the source editor and in a block of the Visual page alike, and two people in one paragraph are merged letter by letter, not refused. The web's source editor shows the phone's caret with its owner's name, and the phone shows the others'.
- **A block of the Visual page being edited** is a stretch of that document, held by two places in it (Yjs relative positions) that move with what is typed before and inside it, so it stays that paragraph whatever happens around it. The page stays as it is under the block meanwhile; what arrived is drawn when *Done* is tapped. When the paragraph is removed elsewhere, the edit ends.
- **When the connection drops** (a phone's does) the document is kept, as the web's editor keeps its own: the block or the source file stays open, marked *Offline*, and typing goes on in it; when the socket is back the two sides exchange what each lacks, so what was typed meanwhile goes out, once, and what others typed comes in. The app retries after 2, 4, 8 … at most 20 seconds. What is not kept is the document of an app that is closed while offline.
- **While an input method composes** (Pinyin before the characters are chosen) nothing is sent and what arrives waits; what was composed goes out first when it ends.
- **A file's text changing** is also told as a `text` event when the server has saved it (`lib/server.mjs`): clients that are not on a file's collaboration socket read the files again on it — the app does so for a file it has no socket on. (The web's Visual page is on the sockets itself since 2026-11-26, `web/src/visual/live.js`: what is typed on the phone shows there letter by letter.)
- **Where the sockets do not get through** (a proxy that drops WebSockets) the app falls back: a block is saved when one says so, sent as the block as it was read and as it is now, not as a bare change at an offset — the server writes it where the block stands now, or refuses when the block itself was changed meanwhile — and the project's fingerprint is asked every eight seconds. A comment carries its block's source for the same reason.
- **The desktop app** builds from the server's manifest: after an edit on the phone it finds that file, and only it, out of date.
- The library has no event socket: it is read when its page comes up and when the app comes back to the front.

`e2e/scratch/three-way.mjs` holds the three to it against one server: the web app in a browser, the requests the app makes, and the desktop's build folder. `test/ios-collab.test.mjs` runs the app's own collaboration code (the bundle, in a bare JavaScript context as on the phone) against a real server beside a second editor, a dropped socket included. `e2e/scratch/live-visual.mjs` is the web's side (source editor or Visual page, as another person, in Chromium or WebKit) for a look beside the app in the simulator.

## How it is built

- `shared/flowdoc.js` turns a project's files into display blocks with styled runs (`flowDocument`): the reader of LaTeX is `shared/texdoc.js`, the one the Visual view and the Word export use. `ios/build-core.mjs` bundles it into `ios/Miraleaf/Resources/core.js` (git-ignored), which the app runs in JavaScriptCore (`Core/TexCore.swift`). `test/flowdoc.test.mjs` holds the model to the sample paper and to every template.
- Formulas are set by [SwiftMath](https://github.com/mgriebling/SwiftMath) (MIT; a Swift package the project resolves) as images that take the text's colour; inline ones sit on the baseline of their line (`Core/MathRenderer.swift`, `Core/InlineText.swift`). What it cannot set is shown as its source. So is a formula past the limits of `Core/MathLimits.swift`: SwiftMath reads and sets a formula by recursion on the main thread, and without limits a formula written into a paper closes the app of everyone who opens it. The limits are 4,000 Unicode scalars of source, a weighed nesting depth of 48 (fifteen roots inside one another), an image of at most 10,000 pt a side and 2,000,000 pt², and a store of images that is emptied past 6,000,000 pt² or 4,000 entries; two sources that stop SwiftMath 1.7.3 at any depth are kept from it too (a table counting two rows within one cell, as in `a \\ x^\\ \\ b`, is refused; `\textcolor` is read as `\color`). The depth is counted by following SwiftMath 1.7.3's own reader step by step, since arguments nest without braces: when the package moves, the count has to be checked against the new reader.
- `Core/Download.swift`: where a download may go when someone else wrote its address (`PublicAddress`) and the fetch that holds to it (`Download`), used for the library's PDFs.
- `ios/core/collab.js` (Yjs, y-protocols and lib0 behind a handful of calls: open, receive, edit, cursor, peers, and anchors for a block) is bundled into the same `core.js`, with `ios/core/prelude.js` for what JavaScriptCore lacks of a browser (random numbers, timers). `Core/Collab.swift` (`CollabHub`) runs it in a context of its own on the main thread, one socket per file, so a text view and its document change in one step and an offset in the one is an offset in the other. `Features/Paper/LiveTextView.swift` is the text view (what was typed found as one changed stretch, what arrives written in under the caret, the others' carets) and `LiveBlockEditor.swift` the block of the Visual page on it; `BlockEditor.swift` keeps the saved kind for a file without a socket.
- `Core/Theme.swift` (the client's colours, type, button and chip), `Resources/Fonts/` and `Assets.xcassets/Icons/` (its fonts and icons: `ios/FONTS.md`, `node ios/build-icons.mjs`), `Core/Zoomable.swift` (the zoom container), `Core/JSON.swift` (answers read without a model of their own, for the panels).
- `Core/API.swift` (requests, CSRF), `Core/Events.swift` (the event sockets, in a URL session of their own), `Core/Session.swift`, `Features/…` (one folder per screen), `Localizable.xcstrings` (English and Chinese).

```bash
ios/build.sh                 # bundle the shared JavaScript and build for the simulator
```

The script checks the app in `ios/build/Build/Products/Debug-iphonesimulator` and keeps Xcode's log in `ios/build/simulator-build.log`. A simulator model is only needed when installing the app.

`MIRALEAF_SERVER` in the environment, or `defaults write com.lunemira.miraleaf miraleaf.server <address>`, points a development build at a local server.

## Limits

- The phone does not show who else is on the Visual page, only carets inside a block or a source file that is open (the web's Visual page says where its caret is while a text is typed into).
- A live edit has no *Cancel*: what was typed is in the file, as in the web's source editor; the text field's own undo takes it back.
- A block is edited as its LaTeX source. Figures drawn by TeX (TikZ, plots) are a placeholder; see the PDF.
- The panels show what the server gathered and do each panel's main action; not on the phone: citing from the library into the text, the audit and the *Find published* of Refs, editing the graph, a round's reviewers and note, the Submit panel's profile, revision and export, a version's diff, invitations by mail, files added, renamed or removed.
- Not there yet: suggesting mode, annotations and asking in the reader, the library's PDFs from a synced folder or WebDAV, a share extension, notifications, account deletion in the app (the App Store asks for it where an app makes accounts).
