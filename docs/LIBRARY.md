# Library: papers, posts and pages, shared as metadata

The library holds what a researcher reads around a paper: papers, blog posts, X posts, 小红书 notes and other pages. They are saved with one click from the browser while reading, grouped into collections, linked to each other, and shared with collaborators. What is shared is **metadata** — title, authors, where it came from, identifiers, tags, notes, links between items. **PDFs are never stored on the server**: the desktop app keeps them on each person's computer.

## Model

| | |
|---|---|
| **Collection** | The unit of sharing. Every user has one personal collection (*My library*) that is never shared; other collections have members with the roles owner / editor / viewer. |
| **Item** | `kind`: `paper`, `blog`, `post` (X, 小红书), `web`, `note`. Fields: `title`, `authors`, `date`, `venue`, `url`, `site`, `ids` (`doi`, `arxiv`, `openreview`), `abstract` or `excerpt`, `quote` (text selected when it was saved), `images` (links only), `pdfUrl` (where the desktop app can fetch a PDF), `tags`, `note`. |
| **Concept** | An item of kind `concept` with a `conceptType`: `method`, `dataset`, `task`, `metric`, `topic`. Concepts are the nodes the ontology adds between sources; identified by their name, so "Self-attention" and "self attention" are one concept. |
| **Link** | Between two items of a collection: `cites`, `extends`, `discusses`, `contradicts`, `related` between sources; `proposes`, `uses`, `evaluated_on`, `about` from a source to a concept. |
| **Annotation** | A highlight or note made while reading an item's PDF: page, rectangles in PDF points, the selected text, a note, a colour; `ai` for a kept answer. Shared with the collection like the item; only its author changes it. |

An item's identity inside a collection is its DOI, else its arXiv id, else the post id (`x:<status>`, `xhs:<note>`), else its URL without tracking parameters. Saving the same source again — from the arXiv abstract and then the PDF, from arXiv and then the publisher's DOI page, a link pasted twice — updates the one entry: fields it lacked are filled in, tags merged, a new note appended; nothing anyone wrote is overwritten. Copying an item into another collection copies its metadata but not its personal note.

Every source gets a **citation key** when it is saved (`brandao2017translation`), unique in its collection and never changed afterwards, so a `\cite{…}` keeps working; a key made before the author or year was known (`anon…`, `…nd…`) is replaced once both are. It can be edited.

Tables: `collections`, `collection_members`, `collection_invites`, `library_items`, `library_links`, `library_annotations`, `library_references`, `project_collections`, `feature_uses` (`lib/store.mjs`). Code: `lib/library.mjs` (server), `lib/library-ai.mjs` (one-shot model calls), `shared/capture.js` (page → item, pasted text → item, arXiv/Crossref answers, BibTeX — used by the server, the web app and the clipper), `web/src/pages/Library.jsx`, `web/src/pages/Reader.jsx`, `web/src/components/LibraryGraph.jsx`, `web/src/components/ProjectLibrary.jsx`, `desktop/library.mjs` (local PDF store and WebDAV).

## The Library page

The page was reworked from what users of reference managers say they want and what they complain about (Zotero's forums, Hacker News, V2EX, the issue lists of Better BibTeX, JabRef and Paperlib, read 2026-11-23): keys that never change, a preprint that becomes its published paper, a `.bib` per project without junk fields, an "incomplete" filter with a bulk update that reports what it did, pages in the citation for a book.

- **Sidebar** shows collections, tags and counts for *Recently added*, *Preprints*, *Incomplete* and *Untagged*. *Browser clipper* opens the extension download and connection instructions for this server.
- **The list is a table**: title and authors, where it appeared by the venue's short name (`NeurIPS`, `CVPR`, `Nature`) with a mark on a preprint and a `!` on an incomplete entry, year, when it was added. A column head sorts (the choice is kept). The arrow keys walk the rows; `/` goes to the search box.
- **Several at once**: the box at the left of a row, or ⌘/Ctrl- and Shift-click, selects; a bar then offers *Add to a project's .bib*, *Find published*, a BibTeX export for a target, a tag, a copy to another collection, delete. *Find published* answers with three counts — updated, still preprints, could not be checked.
- **The cite card** of an item, under its title: the citation key (a click copies `\cite{key}`), whether the entry is complete or what it lacks, the entry itself as a chosen submission target writes it (copied with one click), *Find published* for a preprint, and *Add to a project's .bib*.
- **Export**. Choose a submission target under *⤓ BibTeX* to download the current list, or use the bulk bar to download just the checked rows in that list. Concepts can be tagged, copied and deleted. They are excluded from citations and BibTeX. *Full graph · JSON-LD* downloads the entire saved collection, including concepts and links, regardless of the current filters. Both exports keep the library open and leave drafts untouched.

Code: `web/src/pages/Library.jsx`, `web/src/components/library/` (`LibraryTable`, `SideFilters`, `CiteCard`, `BulkBar`, `status.js`), `web/src/pages/library.css`.

## Adding items

- **Browser clipper** saves individual pages, passages, media sources and lists of links.
- **The add box** on the Library page takes an arXiv id or URL, a DOI, any link, or a share text copied from an app: 小红书's "【标题】… http://xhslink.com/… 复制本条信息…" and X's links. For arXiv ids and DOIs the server fills in the metadata from `export.arxiv.org` (falling back to the `citation_*` tags of the `arxiv.org/abs` page when the API is slow or rate-limited) and `api.crossref.org` — the only hosts the server fetches for the library (no arbitrary URLs, so no request forgery through it); answers are cached for a week. Other links are saved with what was pasted; clipping the page later fills them in.
- **A PubMed id or an ISBN** in the add box, and **Import** for the file a reference manager or a database exports (RIS, EndNote, PubMed's `.nbib`, BibTeX): see *PubMed, books, and files from reference managers* below.
- **BibTeX** export of a collection (⤓ BibTeX), for a project's `.bib`.

## Batch collect

In a writable collection, **Batch collect** accepts pasted links, DOIs and arXiv IDs. Choose **Extract from reports** for references in PDF text and clickable links, or **Import paper PDFs** for one record per selected file. The browser reads the PDF locally. The preview sends identifiers for metadata lookup. It ignores local file and application links, folds versions and figure anchors into the same arXiv paper, and initially leaves ordinary web links from reports unchecked. A scan of an image-only PDF needs a text layer or clickable links.

Review the titles and selection. Group by topic, report section, source or year and edit folder names before saving. Topic suggestions use title and section keywords. A folder is a field on a collection item, so it uses the same permissions, duplicate handling and citation keys as the rest of that collection. A second import preserves an existing folder. Edit the field on an item to move it. The sidebar filters by folder.

**Download folders** creates a ZIP locally with a combined `library.bib`, individual BibTeX entries and source cards, including page numbers and figure links when available. It bundles paper PDFs selected in the second mode. Links remain links. The ZIP does not fetch remote PDFs or include the report itself. Saving to the collection stores metadata only.

## Subscriptions

**Subscriptions** (`/subscriptions`) is private to the signed-in account. Describe a topic in a sentence. The agent proposes a plan in chat or asks a follow-up question. Refine it in the same conversation, undo changes or expand the source timing and settings. **Confirm subscription** saves the plan and starts the first scan. Closing an unconfirmed draft leaves the schedule unchanged. See the [Chinese guide to conversations and source selection](SUBSCRIPTIONS.zh.md).

On an AI-enabled server, the planner sends the current draft, message and up to six recent exchanges to the configured model. A new agent plan defaults to semantic screening. The visible card summarizes the schedule. Expand settings to inspect the research goal, core, supporting and weekly topics, eligibility tests, exclusions, watch list and evidence fields. Each scan sends the research plan and up to 60 candidate titles, dates, material types and abstract excerpts of up to 2,000 characters in two batches. Repeat arXiv versions include the previous excerpt for comparison. Legacy semantic subscriptions without a research plan retain the earlier 48-record limit. The agent can select work without a literal phrase match, or reject an exact but incidental mention. Recommendations require a reason and a quote that occurs in that title or abstract. If screening fails, the issue flags the error. Optional AI readings independently analyze selected abstracts. All model calls use the library's AI accounting. The plan estimates the first issue separately from incremental issues. The full calendar month uses an editable example volume of new candidates and readings. The screening response includes an optional structured evidence section. Its share of weighted output is estimated from serialized bytes and deducted from the screening line. Company, profile, proceedings, first-page and repository checks make network requests without model calls. Candidate caps of 15, 30 and 60 control screening independently of how many papers receive readings. Completed issues display rounded per-call usage totals. Percentages use the account's monthly allowance. Accounts with no fixed allowance can enter a reference budget.

Without a model, the app identifies local rules as the planner and filter. It understands a limited bilingual vocabulary and basic changes to phrases, sources, frequency, time and count. The local filter requires a phrase match. In both modes, **Require any** and **Exclude** filter candidate text and metadata. **Prefer** can move a paper up within the same recency tier without changing its displayed score or eligibility.

The running API server checks SQLite every 15 seconds, including while the browser is closed. An overdue subscription gets one catch-up scan. A lease prevents simultaneous runs of the same feed. Pause stops future scheduled runs. Scan now, browse past issues, mark papers read, and delete a feed independently of the library.

**Inbox** brings together papers from every issue. Search titles, authors and abstracts, filter by topic, and sort by scan time or recommendation score. **Follow this search** opens a new conversation with the search text prefilled. Confirm the proposed plan before it runs. A topic's name opens its latest issue. Its unread count opens unread papers from all its issues. In the reader, the topic and date link to the original issue.

**Read later** is a private list of starred entries. Starring leaves read status and the library untouched. Deleting the subscription removes its stars. **In library** shows entries saved from subscriptions to collections you can still access. New scans check the account's existing issues across topics, its personal library and papers the user added to accessible shared collections. Old issues remain intact. A higher version of a previously delivered arXiv paper can appear as a revision.

Use **J** and **K** to move between papers, **S** to star, **M** to toggle read status, **/** to search the inbox and **?** for help. Previewing the first entry leaves it unread. Selecting a paper marks it read. The unread list stays in place until you refresh or change filters. **Mark page read** applies to the current results page (up to 40 papers) or the current issue filter. Undo restores the entries changed by that action while you remain on that page.

### When to scan

A new subscription starts with the device's IANA time zone and a suggested scan time. Default suggestions for arXiv allow 30 minutes after the estimated API refresh and start no earlier than 09:30 locally. Other sources default to 09:30 unless the plan specifies a time. You can change the time zone and time separately. The preview uses the server clock. The saved schedule follows the selected zone even when the browser is closed. When travelling, you see both the scheduled and device times. **Use device zone** keeps the wall-clock time and changes the zone when you save.

Weekdays mean Monday through Friday in the subscription's zone. A missed weekday scan waits over the local weekend. The scheduler does not check regional public holidays. When clocks move forward, a skipped time shifts by the length of the gap. Repeated times run once at the first occurrence. Manual and initial scans run immediately. Older subscriptions without a time zone retain their original Asia/Shanghai schedule. New API clients should send `timeZone` explicitly. A new API request without one defaults to UTC.

The editor converts the [arXiv announcement schedule](https://info.arxiv.org/help/availability.html) from America/New_York into the scheduled zone, including daylight saving changes. The estimate of API availability follows the [documented midnight cycle](https://info.arxiv.org/help/api/user-manual.html). Issue history, source timestamps and scan times display in the viewing device's zone. UTC search boundaries and original publication dates are preserved. Holidays, service delays and indexing can change it. Each issue distinguishes the returned feed timestamp, the newest returned entry version and scan time. The [Crossref index time](https://www.crossref.org/documentation/retrieve-metadata/rest-api/tips-for-using-the-crossref-rest-api/) describes a metadata change. For recency we use the publication date. The displayed index time is the latest among returned records.

### Which papers qualify

**Adaptive** starts with three calendar months, configurable from one to six. First issues can extend to six months if too few eligible papers remain. A scan may fetch the wider window in one request. Later issues prioritize a recent window of seven days by default (adjustable from 1 to 90 days). Semantic plans persist every successfully screened candidate per feed, even when nothing is published. They skip older batches before model calls, compare arXiv abstracts locally before reviewing changed evidence, and do not backfill. Local plans may offer up to three older picks within the past month. After three nonempty issues or ten articles marked read, this falls to one, with stronger evidence required. The recent window always takes precedence. Changing the query or required terms starts a separate progression for that set of terms. **Recent only** skips both the initial review and all older picks.

Search phrases go to the selected sources. New agent plans use up to three query groups per scan. Each group requests up to 100 recent arXiv results and 80 Crossref records sorted by publication date. Crowded Crossref searches can add separate recent and earlier searches of up to 80 records each. The reader shows when retrieval was bounded. A failed source or stale arXiv feed prevents older picks. After the first issue, a truncated recent search also blocks them. Counts describe retrieved records only. Each issue contains at most 20 papers.

OpenAlex, ERIC and DataCite return up to 60 records per query. PubMed via Europe PMC (MED) returns up to 40. A truncated window can trigger a second query for recent records. DataCite searches dataset registrations and checks the issue date separately. Records without a full date or with explicitly year-only or month-only precision are skipped. Record changes, indexing and registration dates describe the retrieved batch. They do not establish when a work was published.

After checking title or abstract phrases, exclusions, dates and duplicates, the reader prioritizes new papers, then revisions, then earlier work. New plans use research fit, contribution and support to qualify candidates. Their displayed scores cover fit (25), team (20), community (20), evidence (15), recency (10) and openness (10). Unverified team impact stays blank. Only public repositories explicitly linked as project code in the abstract are checked for current stars, forks and a license identifier. Selected research papers are checked against versioned arXiv first pages, configured company sites and public staff profiles, official acceptance lists and Crossref proceedings. Explicit project leads and corresponding authors are separate. Missing metrics are never inferred. See the [source guide](SUBSCRIPTIONS.zh.md) for scoring and coverage limits.

For earlier subscriptions and local rules the 100 points cover topic match (25), methods or arguments (15), materials or validation (10), source metadata (15), freshness (25) and access (10). For semantic screening the model rates fit, contribution and support for the first 50 points. Fit under 15 or contribution under 6 is ineligible. In local mode these scores use text signals, including evaluation, benchmarks and repositories or discipline-specific methods and materials. These are heuristic signals. Author identity and citation counts carry no weight. Recent picks need 40 points. Earlier work needs 45 and at least one evidence signal, or two in the final tracking stage. Historical issues retain their original scores.

**Save to library** writes only the selected source into a writable collection. **View citation** opens its citation card, where you can add the entry to a project's bibliography. A shared collection's members see the saved metadata. The private feed, its reading instructions and generated commentary stay separate.

## Browser clipper (`extension/`)

A Manifest V3 extension for Chromium browsers and Safari on macOS. Safari loads the same extension files from a native Mac app.

The [Miraleaf download page](https://miraleaf.org/download/#clipper) lists the current package, installation steps, corresponding source and checksums. People who run their own server can enter its address in the toolbar popup.

In the Library sidebar, choose *Browser clipper*, download the ZIP and extract it. In Chrome, open `chrome://extensions`, enable Developer mode and choose *Load unpacked*. Select the folder containing `manifest.json`. Pin Miraleaf Clipper, open it and connect to the same server you use for the Library.

Open the toolbar button or press ⌥⇧S / Alt+Shift+S. Choose a writable collection. The clipper remembers this destination for the toolbar and right-click menu. Members of a shared collection can see what you save there.

- **Page** lets you edit the title, type and authors. When text is selected, the default saves the passage and its source without the surrounding excerpt or images. You can also choose a page excerpt or just the source metadata. Different passages from the same source accumulate in one entry, up to 20,000 characters. Repeating a passage keeps one copy.
- **Links** collects up to 500 candidate links on demand. Filter by title or address, check individual links or select the visible results. Only checked entries are sent.
- **Paste** accepts share text, a note, a URL, DOI, arXiv ID, PubMed ID or ISBN. Paste lists with one link or identifier per line. This mode also works on browser pages where the extension cannot read the document.

Add tags and a note, then click *Save* or press ⌘/Ctrl+Enter. The extension processes a batch in the background. Keep the popup open to retry failed entries. *View item* opens the saved entry in its collection. The Library and Reader show saved passages, source links and available images.

The clipper reads the active page on request. It uses page metadata (Highwire, Dublin Core, Open Graph and JSON-LD), visible text and site-specific selectors. When saving a paper or book, Miraleaf may look up its identifiers in bibliographic catalogues. The clipper sends links for PDFs, images and playback pages. The binaries stay at the source.

| Page | What it becomes |
|---|---|
| arXiv, OpenReview, ACL Anthology, ACM, IEEE, Springer, Nature… (any page with `citation_*` or `dc.*` tags, or schema.org `ScholarlyArticle`) | `paper` with authors, venue, date, abstract, DOI / arXiv id, `pdfUrl` |
| A PDF open in the browser | the browser's PDF viewer cannot be read; an arXiv PDF is resolved by its id through the server, any other PDF is saved as a paper with its URL as `pdfUrl` |
| Blogs (Open Graph `article`, JSON-LD `BlogPosting`/`Article`, Medium, Substack, 知乎专栏, 微信公众号) | `blog` with author, date, site, summary and an excerpt of the text |
| X status page | `post`: text, author and handle, time, photo links, links in the text |
| 小红书 note page | `post`: title, text, author, date, topics as tags, image links; the `xsec_token` the note link needs to open again is kept |
| YouTube, Bilibili, Douyin, Reddit, Weibo, Zhihu answers and other discussions | `post` with the source link and available metadata. YouTube share links match the watch page. Bilibili parts keep their part number. |
| GitHub and Hugging Face | `web` with an excerpt from the README, model card or dataset description when available |
| Anything else | `web` with title, description and an excerpt |

**Connecting.** The popup asks for the server address (default `https://miraleaf.org`) and access to that one origin (optional host permission, asked at that moment), then opens `/library/connect` on the server with a random `state` it keeps. The signed-in user clicks *Allow*; the server issues a token with scope `library` and hands it to the extension's own page (`connected.html`, in the URL fragment, which is never sent over the network), with the `state` unchanged. The connect page only returns to `chrome-extension://`, `safari-web-extension://` or `moz-extension://` pages, and `connected.html` takes a token only with the `state` and server of a connection the popup started (within 30 minutes, once), so a web page that opens it cannot point the clipper at another server or account. A `library` token can list collections, read items, save and edit items, and nothing else — no projects, no account, no ontology; it is listed and revocable under Account → Access tokens.

Build and load:

```bash
npm run build:extension            # extension/dist
npm run build:extension -- --zip   # also extension/miraleaf-clipper-<version>.zip for the Chrome Web Store
```

Chrome: `chrome://extensions` → Developer mode → *Load unpacked* → `extension/dist`.

Right-click a page, selection, link, image or audio/video player for the matching save action. Images keep their source page. Audio and video use the playback page so temporary stream URLs are avoided. A short message on supported pages lets you open the saved entry. The toolbar badge and the recent result inside the popup also indicate success or a problem.

The web build serves the same package at `/miraleaf-clipper.zip`. The toolbar and the classic background worker share the capture logic in `extension/clip.js` and `shared/capture.js`.

### Safari on macOS

On macOS 13 or later, look for **Notarized by Apple** under [Safari on the download page](https://miraleaf.org/download/#safari). When available, extract the Mac ZIP, move **Miraleaf Clipper.app** to Applications and open it once. Choose **Open Safari Extension Settings**, enable Miraleaf Clipper for the active profile and click its toolbar icon on a webpage. Connect to your Miraleaf server and allow access to that server when prompted. The same steps apply to a signed development build on a developer Mac.

For a quick test, Safari also allows a temporary installation. In Safari → Settings → Advanced, show features for web developers. In the Developer tab, choose **Add Temporary Extension** and select the web ZIP containing `manifest.json`. Safari removes this temporary installation on quit or after 24 hours. See [Apple’s installation guide](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension).

Build on a Mac with Xcode. The project at `extension/macos/MiraleafClipper.xcodeproj` contains the host and its embedded web extension. Run `npm run build:extension` to refresh the web files before building directly in Xcode. The following commands also refresh them automatically.

```bash
npm run build:safari                                  # ad hoc local build
MIRALEAF_SAFARI_TEAM='<team-id>' npm run build:safari # installed Apple Development identity
```

Replace `<team-id>` with your Apple development team ID. The command verifies both bundles, checks the embedded files against the web build and, on macOS 15.4 or later with a matching SDK, asks WebKit to parse the extension. The ZIP is written under `extension/safari/`. Ad hoc builds require Safari’s developer option to allow unsigned extensions. A development certificate avoids this step.

### Releasing the clipper on the website

The download page and ZIP files can be updated separately from the web app and desktop installers. On a host already serving the installer page, load the deployment environment, run `npm run build:extension -- --zip`, test it, then run `bash deploy/publish-clipper.sh`. The script backs up the existing page and nginx configuration, publishes the browser ZIP and matching source, and verifies the public download. The web ZIP also works for temporary Safari testing.

For a permanent Mac installation, sign with the team's [Developer ID Application identity](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/) and notarize with Apple. Export `MIRALEAF_SAFARI_TEAM` in the shell. Choose one signing method per build.

**Xcode Organizer with cloud signing.** With the web files built, archive the Mac app for the selected team. In Organizer, select the matching version of Miraleaf Clipper and choose **Distribute App → Direct Distribution**. This uses the Xcode account and can use a [cloud-managed certificate](https://developer.apple.com/help/account/certificates/cloud-managed-certificates/) when the account has access. Wait for acceptance, then choose **Export Notarized App**. Run the following from the repository root.

```bash
bash deploy/notarize-clipper.sh --finish "/path/to/Miraleaf Clipper.app"
bash deploy/publish-clipper.sh "<path to the resulting -notarized.zip>"
```

`--finish` works on a copy, verifies the signed host and extension against this checkout, attaches the ticket if needed, and checks the ticket and Gatekeeper before packaging. It never creates a certificate or submits another build. A local copy of the public certificate alone cannot sign new builds.

**Local signing.** With the signing identity and private key available in Keychain, set `MIRALEAF_NOTARY_PROFILE` to a keychain profile for the same team. During setup, enter the app-specific password only at the secure prompt.

```bash
xcrun notarytool store-credentials "$MIRALEAF_NOTARY_PROFILE" --apple-id "<Apple Account>" --team-id "$MIRALEAF_SAFARI_TEAM"
bash deploy/notarize-clipper.sh
bash deploy/publish-clipper.sh "<path to the resulting -notarized.zip>"
```

The first command is only needed when creating the profile. The second sends the signed app to Apple's notary service. The last command checks the host and extension identities, version, web resources, notarization ticket and Gatekeeper result before updating the website. A later release must include a matching signed Mac package once a permanent installation is offered. The scripts never upload signing credentials to the website.

## Sharing and cost

Sharing is by email with someone who has an account, who is asked first: the collection shows under *Invitations* on their Library page and becomes theirs when they choose *Join* (until then they cannot read it, and its items reach neither their library nor their agent; the owner sees them as invited and can take the invitation back). A self-hosted instance puts no limit on items, sharing or extraction.

Full-paper extraction is the library's expensive feature (about 20–50 k weighted tokens a paper). Before the model is called the server estimates the cost from the text's length (`extractionEstimate`, a little on the high side), so that a usage policy with an allowance (lib/quota.mjs, replaced by a plugin) can refuse with 402 before anything is spent; the panel shows the estimate and, after the answer, what it actually cost, which is counted in the person's AI usage. Re-extracting a paper is counted by paper (`quota.feature / checkFeature / recordFeature`), and a failed extraction counts nothing.

## PDFs on the desktop

The desktop app keeps library PDFs in a store of its own (`desktop/library.mjs`), never on the server:

```
<folder>/pdfs/<sha256>.pdf                 one copy per file, shared by every item that has it
<folder>/index/<sha1(server + item key)>.json   which item it belongs to and where it came from
```

A PDF is filed under its item's identity. When that changes — the title of an item that has no DOI, arXiv id or link is edited; a DOI is learned by saving the work again — the server says so in its answer (`previousKey`) and the app files the PDF under the new identity (`rekey`), as the SDK does for its own folder. Checked in the Electron app (2026-11-23, `e2e/scratch/desktop-rekey.mjs`): a PDF downloaded for a title-only item is still the item's, and readable, after its title is edited in the library page. On another computer that syncs the same store the PDF is found once that computer has synced.

The folder defaults to the app's data folder (`library/`). **Sync** is the user's choice, as in Zotero:

- **A synced folder**: choose a folder that iCloud Drive, Dropbox, OneDrive or 坚果云 syncs (Library → *PDFs on this computer* → *Change folder…*). One small file per entry instead of a shared index means two computers never edit the same file.
- **WebDAV** (坚果云, Nextcloud, a NAS…): the same two folders on the server. A new PDF is uploaded when it is stored; *Sync now* uploads what only this computer has and downloads what only the server has; opening an item downloads its PDF on demand. A downloaded file whose hash does not match its name is refused. The configuration is checked before it is saved; the password is kept encrypted with the system keychain.

### Importing from Zotero

Use the local MCP tool `library_import_zotero` to bring Zotero records into a writable Miraleaf collection. The importer reads Zotero metadata and tags from its local SQLite database or downloads attachments and snapshots from Zotero's WebDAV folder. It merges matching items, keeps PDFs in the local Miraleaf store, and records progress for each source and destination. Run with `preview: true` to see the pending entries and their size before importing.

Local mode includes the largest available PDF attachment for each record. It supports Zotero's storage folder and linked PDFs. WebDAV mode reconstructs paper metadata from the filename, PDF first page or saved citation page. WebDAV requests follow the provider's pacing rules. See the [MCP configuration in the SDK guide](SDK.md#importing-from-reference-managers).

*Download from source* fetches `pdfUrl` (arXiv, an open-access publisher, an author's page). A link that answers with a sign-in page instead of a PDF — a paywall — is refused with a message; *Import PDF…* takes a file downloaded in the browser. In the browser, without the desktop app, the reader opens a PDF from the computer for that visit only.

## Reading

*Read* opens an item in the reader (`/library/read/<item>`): the PDF on the left with a text layer, the side panel on the right.

- **Reading controls** share one toolbar with the back button. Use *Fit to page* to see the entire current page or *Fit to width* to fill the reading area. On narrow screens, tap the zoom percentage for these controls. The desktop app's *Show in folder* action is in the item's library details.
- **Highlight**, **Note** and **Explain with AI** stay active across selections. Choose a tool, then drag over each passage. The arrow beside Highlight lets you pick a colour. Each selection in *Explain with AI* sends a separate question. Press Esc or choose *Select* to return to copying text. You can also select text first and click a tool in the toolbar. Collection members who have the PDF see shared highlights and notes on the page.
- **Ask AI**: questions go to the model with the item's metadata and the text of the pages being read — the current page and its neighbours, plus the pages that mention the question's own terms (a benchmark, a model name) wherever they are, marked by page, up to 24 000 characters (`readingContext` in `shared/capture.js`) — and the selected passage for *Explain*. The text is extracted in the reader's browser; the PDF itself is not sent. Checked with the real model (`e2e/scratch/wm-ask.mjs`): explaining a passage, a trap question (EchoWM cites Plücker rays but does not use them — answered "no", with the pages), a number found on another page by its term (Evoke's WBench scores, Table 1 p. 12), and a fact the paper does not give (answered "not in the text", no guess). Answers can be kept as notes. Quick questions: a five-sentence summary, contributions, method step by step, limitations. Calls are one-shot Messages requests to the configured DeepSeek endpoint (`lib/library-ai.mjs`), metered against the caller's monthly AI allowance like agent turns; viewers of a collection may ask (on their own allowance) but not annotate.

The reader and writing assistant display Markdown emphasis, lists, quotations, tables and code. Wrap inline math in `$…$` or `\(…\)` and display math in `$$…$$` or `\[…\]`. A saved AI note keeps the original text for editing and renders it when reopened. A formula the renderer cannot display stays readable as source.

**Chinese translation.** In the Chinese interface, open a paper's PDF in the web or desktop library and choose **全文翻译**. Miraleaf AI translates the current page first, then works through the remaining pages. Choose **查看原文** or **查看译文** to switch in place. In selection mode, select part of a sentence or several sentences to see the corresponding original sentences. Small labels also show a larger Chinese reading in the selection popup. Highlights and notes use the original passage. Chinese paragraphs wrap within their original columns and page boundaries. The reader adjusts line spacing, indents lists and can reconnect a split citation or a field within a table cell when there is room. Reflow uses the saved text on this device and leaves figures and page numbers in place. Short labels can use adjacent empty space. The reader redraws the shapes and colors behind translated text from the local PDF. Same-page captions can accompany a batch for context, and the reader uses explicit caption definitions to disambiguate short labels, including in saved translations. The reader leaves image-only pages unchanged. Check the original for complex layouts, equations and text embedded in figures.

The reader sends numbered text segments to `POST /api/library/items/:itemId/translate` using the reader's AI allowance. The PDF stays on the device. The server keeps translations out of chat history and shared annotations. The reader saves each completed batch and its matching original sentences in IndexedDB for this account, library item and PDF version. **暂停** stops after the current batch. Reopen the same PDF in the same browser profile or desktop app to resume or read saved translations without another model call for completed batches. Clearing site data removes local translations. The reader warns if local storage is unavailable.

**Reading history.** Each completed question and answer is saved privately for that account and item, along with the page number and any text the reader selected. The server discards the retrieved page context after the model call. Reopening the article restores the conversation through `GET /api/library/items/:itemId/chat`. Removing the item or the reader's membership deletes the corresponding history. Choosing *Save as annotation* creates a separate shared copy.

**PDF citations.** Select a linked page or figure in an answer to jump to the source. The reader briefly highlights matching text, a figure caption or the figure itself. If the only available location is a page, it marks the page. Browser readers can open their local PDF after selecting the link. These temporary marks are never saved as annotations.

## Comparing selected papers

In the list, check the papers you want to compare and choose **Ask agent**. The panel follows the checked papers visible under your current filters. Remove a paper from the panel to uncheck it. Each question keeps its own numbered list, so changing the selection later leaves the citations intact. **Follow up** reselects those papers and includes that exchange with the next question.

Use **Connect an agent** to set up MCP and start listening for library questions. An account agent can collect queued questions when it connects. A project connection only receives questions addressed to it. Questions and replies are private to the person asking, including in shared collections. The local PDF option lets the agent check pages on this computer. See [the SDK guide](SDK.md#questions-about-selected-papers).

## Sources, concepts and paper types

The library has two views, **List** and **Paper map**. *All* and the collection counts include sources only. *Concepts* lists the named entities linked to them. Switching between sources and concepts clears the detail pane and bulk selection.

*Find concepts and links with AI* is available in item details and in the reader's *Extract* tab. For papers, confirm a research type before the model runs. The dialog reuses the previous choice or suggests a type locally from the title, abstract and opening text. You can change it and see the questions for each choice.

| Research type | What to extract |
|---|---|
| Survey | Scope, taxonomy, representative approaches, comparison criteria and open questions. Reviewed work is linked as `about`. |
| Model or method | Original contribution, backbone, training data and processing, inputs, evaluation and ablations. Comparison-only baselines are excluded. |
| Benchmark | New resource, tasks, protocol, metrics and systems evaluated. Baselines are linked as `about`. |
| Other research | Research question, study design, findings and limitations. |

The confirmed `researchType` is independent of the citation `type` (article, conference, book, etc.). Additional custom questions from the collection are included up to the 12-question limit. Other sources continue to use the collection questions.

- It reads the **full text** when a PDF is at hand — the desktop app's local copy, the PDF open in the reader, or a file picked for the purpose (read in the browser, not uploaded) — page-marked, with the reference list removed (it is long and full of other papers' methods). Without one it reads the abstract and says so: base models, data and processing details are rarely in abstracts.
- For each aspect the model returns a short summary in the reader's language, the named things (concepts) and 1–3 **verbatim quotes with their page**. Missing information is marked *not stated*.
- The server checks every quote against the text the model was given (`quoteMatch` in `shared/capture.js`): ✓ when the words are there (spacing, hyphenation and punctuation ignored), ≈ when a word or two differ ("The Teacher is built on…" for "Teacher is built on…"), ⚠ when it is not there — a changed fact or pieces from two passages stay ⚠.
- The model's thinking is turned off for extraction: with it, a long paper's thinking used the whole output budget and cut the JSON off; without it, the six-paper check below scored the same, ten times faster and at a third of the cost. A cut-off or unreadable answer is retried once with a request to be brief and is otherwise an error — never an empty result, which would read as "the paper does not say" (`MIRALEAF_EXTRACT_THINKING=1` turns thinking back on).
- Review suggestions and click *Save selected* to store the paper type, chosen answers (`facets`) and concept links. The item details and reader show the saved answers for the current type. Previously saved answers for other types remain on the item.

A full paper is about 30–120 k characters after the references are removed; one extraction costs about 25 k weighted tokens of the AI allowance (less when the same text is sent again and DeepSeek's cache answers).

**Earlier extraction check on six 2026 world-model papers** (`e2e/scratch/wm-extract.mjs`, DeepSeek, full texts from arXiv: World Motion Models, SolarWM, EchoWM, Alaya-EVOKE, HY-World 2.0, LingBot-World 2.0) with four aspects — camera-motion input representation, data processing, base model, training corpus — against facts looked up by hand: 18/18 checks, 64/64 quotes found in the text (2 close). It named SolarWM's four backbones (Wan 2.2 5B / I2V-A14B, LTX-2.5, MiniMax-H3) and fused-PRoPE camera injection, Evoke's Helios student and Wan2.2-A14B teacher trained on Sekai, EchoWM's relative 6-DoF trajectory with UCPE (not the Plücker rays it cites as related work) on LTX-2.3, and said "not stated" for LingBot-World 2.0's base model, which the paper does not name. The first version of extraction, which read only abstracts with a generic schema, could not have answered most of these.

*JSON-LD* exports the collection with schema.org types (`ScholarlyArticle`, `BlogPosting`, `SocialMediaPosting`, `DefinedTerm`…), `citation` and `about` for those relations and `sl:` properties for the others. Each node's `@id` points to `/library/item/<id>`. Opening it shows the item in its collection after the usual sign-in and membership checks. PDFs and the text of notes stay out of the graph.

## The paper map

The paper map connects papers in a collection using four kinds of evidence.

| Line | Meaning | Where it comes from |
|---|---|---|
| arrow | one paper cites the other | its reference list contains the other paper (arXiv id, DOI or title) |
| blue, thicker with more | they cite the same works | both reference lists; an entry cited by arXiv id in one list and by title in another is one work (any key in common joins them) |
| amber dashes | they share a concept | both link to the same concept or to one family of it — "Wan2.2-A14B" and "Wan2.2-I2V-A14B" are family `Wan2.2` — with each side's relation (builds on, trained on, uses…) |
| green dots | a link someone made | the item links |

Selecting a paper highlights its neighbours and labels the lines; selecting a line lists the evidence: the citation, the shared concepts with each side's relation, and the shared works with links to arXiv and a button to add them to the collection. Without a selection the panel lists the works the collection's papers cite most. Shared references are shown from a threshold chosen from the data (about a third of the largest overlap: papers of one field all cite the same classics), adjustable with the slider.

**Reference lists** are read from the PDF where it is — the reader on opening a PDF, full-text extraction, a download or import in the desktop app, or *Read from PDFs on this computer* in the map — with no model call (`parseReferences` in `shared/capture.js`: numbered and author–year styles, title, arXiv id, DOI, year per entry). Only those fields are stored (`library_references`); the PDF stays where it was. Concepts that are descriptions rather than named things ("internal video data", "web videos", "a pretrained DiT") are not proposed by extraction and never join two papers, since two papers each using their own internal data share nothing.

Checked on the six world-model papers (`e2e/scratch/wm-map.mjs`, real model for the concepts): 52–105 references read per paper; the three citations among them found (SolarWM → LingBot-World 2.0, EchoWM → Alaya-EVOKE, Alaya-EVOKE → LingBot-World 2.0); Self Forcing cited by all six, Genie 3 by five; SolarWM and Evoke joined by the Wan2.2 family as base model, SolarWM and EchoWM by MoGe-2 and ViPE in data processing; World Motion Models, about SE(3) trajectories rather than video world models, apart from the other five.

## Writing with the library

When creating a project, you can link a collection you own or one of its folders and include selected subscriptions. The default is *Skip for now*. To add a single paper, open it in the reader, choose *Add to project*, check the destination, then select *Add reference*. The project gets the bibliographic entry and reuses the key if the paper is already present. Your PDF stays on your device. Select *Cite in project* to go back to the paper and choose where to cite it.

While editing, use *Cite* in the toolbar or press Ctrl+Shift+Space (⌘+Shift+Space on macOS) to search your personal library. On the Visual page, if the paragraph changed while you searched, click where you want the citation or press Escape to cancel.

In *Refs*, choose *Follow research topics* to preview suggestions derived locally from the manuscript title and reference titles. You can edit the topic before opening the subscription draft. You still need to review and confirm the plan.

Open the link button in *Refs* to manage project sources and subscriptions. Editors can share an entire collection they own, or the direct contents of one folder. Select any of your own subscriptions to share their articles too. Project editors see updated titles, abstracts and source links as items change. Personal notes, annotations, subscription queries and local PDFs stay private. Each writer can hide shared sources in their own *Refs* panel and still follow citations.

In Visual and source views, hover over a citation to see the matching sources. The book opens a source in a new tab. The question mark starts a library search. For a grouped citation, choose the individual key you want.

Linking, browsing, following updates and unlinking leave all project files unchanged. Importing or citing adds only the chosen reference and reuses an existing entry when possible. The MCP `cite` tool proposes changes for a person to approve. Older `library.bib` files remain intact. To share the underlying sources of an older link, the collection owner must explicitly save the scope in *Refs* or link the collection again.

## Citing: a project's bibliography

The *Refs* panel of a project (`web/src/components/ReferencesPanel.jsx`) has two sides.

**Library.** Search a collection; each row shows whether the project's `.bib` already has the paper (and under which key, cited how often). *Import* writes the paper into the project's own `.bib` — the file `\bibliography{…}` names, else the first `.bib`, else a new `references.bib` — as an entry in the conventions of the project's **submission target**. *Cite* puts `\cite{key}` at the caret: in the Visual page at the caret of the paragraph being edited (when no paragraph has it, the citation waits for the next click into the text; Escape calls it off), in the source editor at the cursor, otherwise on the clipboard. A paper not yet in the `.bib` is imported by the same click. The small field beside the button takes **pages** — `33-35` gives `\cite[pp.~33--35]{key}` — which is how a book is cited to the page: one `@book` entry, the page in each citation (biblatex and gbt7714 get the bare number, since they add the prefix themselves). An import is the person's own edit: it is written into the file directly, and collaborators see it arrive.

**In paper.** Every entry of the project's `.bib` files: its key (a click goes to it in the file), how often it is cited, a mark when it is still a preprint or lacks a field, and the keys the paper cites that no file defines. *Find published* looks one entry up and shows the entry it would become; *Replace* writes it in place with the key kept. *Check preprints* does all of them.

### Submission targets

The target is read from the project's source — the style package of a venue (`neurips_2026`, `iclr2026_conference`, `icml2026`, `aaai26`, `acl`, `cvpr`), the class (`IEEEtran`, `acmart`, `llncs`, `elsarticle`), the `\bibliographystyle`, biblatex's style — and can be chosen by hand in the panel (kept per project, `project_meta` key `bibliography`). Each target's rules come from its author kit or guide, read on 2026-11-23, and from running BibTeX with the kit's `.bst` on one test file (`shared/bibformat.js`, `BIB_TARGETS`):

| Target | Venue names | A paper only on arXiv | DOI / URL | Notes |
|---|---|---|---|---|
| Plain BibTeX, NeurIPS, ICLR, IJCAI | the proceedings' own title | `@article`, `journal = {arXiv preprint arXiv:…}` | none for a paper with pages (plainnat prints both as extra lines); the link when nothing else locates it | NeurIPS ships no `.bst` and asks only for consistency |
| ICML | own title, with publisher and address | same | same | the kit asks for page numbers and for braces around capitals |
| AAAI | own title, publisher and address | `@misc` with `eprint`, `archivePrefix` (the kit's own form) | none (the style prints neither) | `aaai.bst` keeps titles as typed |
| ACL / EMNLP / NAACL | the Anthology's title, month, address, publisher | `journal = {Computing Research Repository}`, `volume = {arXiv:…}` (the kit's sample) | DOI and Anthology link | the instructions ask for the refereed version, not the preprint |
| CVPR / ICCV / ECCV | the acronym (`CVPR`, `NeurIPS`), as the kit's `main.bib` | `@article`, arXiv preprint | none | `ieeenat_fullname` drops volume, DOI and URL of a conference paper |
| IEEE | abbreviated (`Proc. IEEE/CVF Conf. Comput. Vis. Pattern Recognit. (CVPR)`, `IEEE Trans. Pattern Anal. Mach. Intell.`) | `@misc`, `note = {arXiv:…}` | DOI, month | the Reference Guide abbreviates; `IEEEtran.bst` does not do it for you |
| ACM | own title, publisher, address | `@misc` with `eprint` | DOI | |
| Springer LNCS, Elsevier, Springer Nature, APA | own title | arXiv preprint | DOI | |
| Nature | abbreviated | `Preprint at \url{…}` | none | |
| GB/T 7714 | own title, place and publisher | `@misc` with `eprint` and link | DOI; link and day of access for what is online | `langid`; pages as a bare number in the citation |
| biblatex | own title | `@online` with `eprinttype = {arxiv}` | DOI | accents stay as Unicode (biber) |

*Venue names* can be overridden per project (full, abbreviated, acronym). A venue is named the same way whichever source the entry came from: `shared/venues.js` knows about sixty conferences and journals under their many spellings ("NIPS 2017", "Advances in Neural Information Processing Systems 30", "2016 IEEE Conference on … (CVPR)", "ICLR (Poster)") with the title their own proceedings carry and their IEEE abbreviation. A venue it does not know is written as its record gives it and is never abbreviated by rule; a workshop or a findings volume is not its conference.

What every target gets, because `.bst` files read bytes and re-case titles: capitals that must survive are braced (`{BERT}`, `{ImageNet}`, `{U-Net}`, `Non-{Gaussian}`, single letters that are names, about 160 names of people, places and languages) — the first word and the word after a colon need none; accented Latin letters become commands (`{\L}ukasz`, `Hrub{\'a}`), since a style that abbreviates "Łukasz" otherwise cuts the letter in half; a book's title is left as written; inline math in a title stays math. A book's edition is a word for the classic styles ("Second") and a number for gbt7714 and biblatex. Proceedings editors, abstracts, keywords and file paths are never written. Once a paper is published its entry does not mention arXiv.

### The published version of a preprint

A paper saved from arXiv is, as far as the library knows, a preprint. *Find published* (the cite card, the bulk bar, the *In paper* list, and every import into a project) asks where it appeared and reads the entry from the venue's own record — what authors do by hand for NeurIPS and ICLR papers (`lib/published.mjs`):

| Asked | For | Gives |
|---|---|---|
| OpenAlex, by the arXiv DOI | the published location it joins to a preprint | the venue's page (a `proceedings.neurips.cc` or `proceedings.iclr.cc` address) or the DOI, with pages |
| DBLP's SPARQL service | the record with the preprint's title and an author in common | venue, year, pages, DOI, the venue's own page; "ICLR 2014" for a paper whose only record is under its arXiv key |
| OpenReview's search by title (both of its APIs) | papers accepted at the venues it hosts (ICLR, NeurIPS, ICML, TMLR) and the DBLP records it mirrors | the venue's BibTeX |
| Crossref, by title and first author | everything that registers a DOI (IEEE, ACM, ACL, AAAI, Springer, journals) | the DOI |
| the year listings of the NeurIPS, ICLR and PMLR proceedings | only when DBLP could not be reached | the paper's page |

and then reads the record itself: the BibTeX file of the NeurIPS or ICLR proceedings page, the BibTeX on the paper's PMLR page (ICML, AISTATS, CoRL…), the ACL Anthology's `.bib` for an ACL DOI, Crossref for any other DOI. Where the venue's file leaves something out (NeurIPS's older files have no pages) the index's value is kept.

A match is the same title — letters and digits, case and punctuation aside — and, where both sides name authors, a family name in common. Reposts on another preprint server, rejected and withdrawn submissions and workshop versions are not publications. Applying the result changes the item's type, venue, year, volume, pages, publisher and DOI; its title's wording, its authors, its citation key and its arXiv id stay, so nothing that cites it breaks. When the collection already holds the published paper as an item of its own, the preprint is left as it is.

Only these hosts are fetched, with addresses built from identifiers and from links whose shape is checked; requests carry the title or identifier and the client name, nothing about the user. One request at a time per host. A found publication is remembered for a month, "nothing found" for three days, and a search that could not reach its sources not at all; the whole search gives up after 40 s and says so. Not asked: DBLP's search and record pages (all three of its hosts answer automated clients with a browser check — its SPARQL service is the one meant for programs), Semantic Scholar (its keyless pool answers 429 from shared addresses) and OpenAlex's title search (rate-limited without a key).

Checked against the live services (2026-11-23, `e2e/scratch/published-live.mjs` and the two browser scripts): Attention Is All You Need → NeurIPS 2017, vol. 30, pp. 5998–6008; Adam → ICLR 2015; BERT → NAACL 2019 from the Anthology (month, address, DOI); Deep Residual Learning → CVPR 2016, pp. 770–778; CLIP → ICML 2021, PMLR 139; Auto-Encoding Variational Bayes → ICLR 2014; Scaling and evaluating sparse autoencoders → ICLR 2025; AlphaFold (no arXiv id, by title) → *Nature* 596; Proximal Policy Optimization stays a preprint. Through the development machine's proxy a lookup took 2 to 45 s (DBLP's service alone 7 to 30 s); OpenAlex or a proceedings site failed now and then (a 504, a dropped connection) and the next source answered — once with DBLP's record standing in for the NeurIPS file, which costs the publisher's name the venue table then supplies.

Routes: `GET /api/projects/<id>/bibliography`, `PUT …/bibliography/settings`, `POST …/bibliography/import` (`{ itemIds, lookup }`), `POST …/bibliography/check` (`{ key, apply }`), `POST /api/library/items/<id>/published` (`{ apply }`). Code: `lib/bibliography.mjs`, `lib/bibfile.mjs` (the `.bib` text: entries, the two edits, cited keys), `lib/published.mjs`, `lib/routes/bibliography.mjs`, `shared/bibformat.js`, `shared/venues.js`. Tests: `test/published.test.mjs` (answers recorded from the services in `test/fixtures/published/`), `test/bibliography.test.mjs`.

Known limits: a journal the table does not know is not abbreviated for IEEE or Nature (no word list is applied); names are written "Given Family", so a family name of several words relies on BibTeX's own reading; a corporate author is not double-braced; the reader does not yet offer "cite this page" (PDF page numbers are not the book's printed ones); an entry replaced in a `.bib` loses fields the library does not model (a `note`, a `keywords` line); a preprint accepted last month may be in no index yet.

### The audit: every entry held to its record

Agents write entries too, and people paste them from anywhere. The audit (`lib/bibaudit.mjs`) looks up every entry of the project's `.bib` files, whoever wrote it, where its paper is recorded — its DOI at Crossref, its arXiv id at arXiv, its ISBN at Open Library, else its title on arXiv and Crossref and then where conference papers without a DOI are recorded (DBLP, OpenReview, the proceedings, as above) — and holds its fields to that one record:

| Status | Meaning | What to do |
|---|---|---|
| verified | a record of the same paper, fields in agreement (small differences — a preprint's year against its publication's, a title's capitals — are notes) | nothing |
| mismatch | the same paper, but title, authors, year (more than a year apart) or venue disagree with the record | *Use record* writes the entry rewritten from the record, key kept, in the target's conventions |
| hijacked | the entry's DOI or arXiv id is another paper's (what most fabricated references in audited conference papers do) | fix the identifier |
| not-found | the services answered and none has the paper | check it; *Confirm* when it is right — not found is not fabricated |
| unverifiable | a service was out of reach, or the work is not where these services look: a title in Chinese, Japanese or Korean (CNKI, Wanfang are not asked), a web page (pages are not fetched) | *Confirm* by hand |

Results are kept per entry text (`project_meta` key `bibaudit`), so an entry is looked up again only once it changes; a person's confirmation is kept the same way. The *Audit* button of the *In paper* side runs it in the background and each entry shows its badge; agents call `bib_audit` (about 40 s a call, then `remaining`), the command line `miraleaf.mjs audit`. The first 5,000 entries of a project are audited and listed; the answers say how many more there are (`more`; `notAudited` to an agent). The Submit checks carry the result: a hijacked identifier is an error, a mismatch and a reference not found are warnings, the rest a count (docs/SUBMISSION.md). Routes: `GET`/`POST /api/projects/<id>/bibliography/audit`, `POST …/audit/confirm` (`{ key, confirmed, note }`), `POST …/audit/fix` (`{ key }`) — confirming and fixing are a person's (a session or a `full` token). Tested with recorded answers (`test/research-agent.test.mjs`, the browser script `e2e/scratch/research-ui.mjs` in Chromium and WebKit) and against the live services once (Claude Code with `deepseek-flash`, `e2e/scratch/research-live.mjs`): a year changed from 2017 to 2019 was found as a mismatch, an invented paper as not found, the template's two real entries as verified.

### Citations checked against their sources

That a cited paper exists does not mean it says what the sentence claims. `citation_contexts` gives an agent every citation with the sentence that makes it and, per key, the library item holding the work, so that it can read the work itself where its PDF is (`library_pdf_text` on the user's computer); `citation_record` files the verdict — supported, partial, unsupported, abstract-only, unverifiable — with the passage it rests on and its page, the quote checked against the pages that were read, 1,000,000 characters of them at most (`lib/citecheck.mjs`, table `citation_checks`). One call reads 2,000 citations of a file and 5,000 of the project and says which files it did not read to the end (`incomplete`); a sentence that has no end within 1,500 characters of its citation is cut 450 characters either side of it. A partial or unsupported verdict becomes an anchored comment on the sentence (*Citation check · key*), so the authors settle it on the Visual page, and resolving that thread settles the finding; nothing changes or removes a citation. `cite` can file the passage as it cites (`support`; pages past that length leave the quote unchecked, and the answer says so: `unchecked`). A verdict is kept by key and sentence with the citations left out of the sentence's text: it holds when a citation is added to the sentence and lapses when its words change. The Submit checks list unsupported citations not yet settled and count the rest. The `verify` playbook takes an agent through the audit and the checks in small batches with a fresh context each. Not done: the built-in agent has no PDFs and can only file abstract-only verdicts; nothing checks a citation's support without an agent.

## From outside: the SDK

An agent outside Miraleaf (Claude Code, Codex) works with the library through the SDK ([SDK.md](SDK.md)): search, add, tag, copy between collections, link, annotate, file aspect answers, read the network, and `cite` a saved paper in a project. The one-file client reads the PDF store above on the computer it runs on — it searches inside the PDFs, imports PDF files (the same store entries the desktop app writes) and sends reference pages to be parsed — and keeps the text it read in a third folder, `text/<sha256>.json`. The built-in agent has the same library tools, without the PDFs.

## PubMed, books, and files from reference managers

Three more ways in, for people whose literature is not on arXiv: a PubMed id, an ISBN, and the file a reference manager or a database exports. An item that comes in this way is an item like any other — nothing marks where it came from.

**What a paper is.** A `paper` may have a `type`: `article`, `book`, `chapter`, `conference`, `thesis`, `report` (absent on preprints and on items saved before types existed). With it come the fields a citation of that type needs: `volume`, `issue`, `pages`; `publisher`, `place`, `edition`; `editors`; `degree` for a thesis ("PhD", "硕士"); `language` (`en`, `zh`). A chapter's `venue` is its book; a book has a publisher and no venue; a thesis's school and a report's institution are its `publisher`. `ids` also holds `pmid`, `pmcid` and `isbn` (always the 13-digit form, without hyphens). In the item's form the type is the second select, and the fields follow it: *Publisher / Place / Edition* for a book, *Volume / Issue / Pages* for an article.

**Identity** gains two rungs: DOI, then arXiv id, then **PubMed id**, then a **book's ISBN** (a chapter shares its book's ISBN, so a chapter is never identified by it), then the post id, then the URL, then the title. A PubMed link saved bare and the record looked up later are one item; so are a book found by its ISBN and by its DOI, and by its ISBN-10 and its ISBN-13.

**The add box** recognises, besides arXiv ids and DOIs: `PMID: 99000417`, a bare number of PubMed's length, a `pubmed.ncbi.nlm.nih.gov` link; `PMC99000417` or a PMC link; an ISBN-10 or ISBN-13 with or without hyphens, when its check digit holds (a number that fails the check stays a note, so an ISSN or a typo is not taken for a book). The server fills in the rest (`POST /api/library/lookup` with one of `arxiv`, `doi`, `pmid`, `pmcid`, `isbn`; `library.resolve` in `lib/library.mjs`):

| Identifier | Asked | What comes back |
|---|---|---|
| PubMed id | NCBI E-utilities, `efetch` | full author names (and a collective author), journal, date, volume, issue, pages, DOI, PMC id, the abstract with its section labels, the language. Titles lose PubMed's final period and, for a translated title, its brackets |
| PMC id | NCBI's id converter, then `efetch` | the PubMed record the PMC article belongs to; its DOI through Crossref where it has no PubMed id |
| ISBN | Open Library (two views of one record: the work's authors; the edition statement and language) and Crossref's `isbn` filter, both at once | a `book` with authors or editors, publisher, place, year, edition. Crossref's record is the publisher's own (Springer, Elsevier, university presses register their books): where it names an author or a publisher it is kept, and Open Library's adds what it leaves out (place, edition, language). Else Open Library's is used, with the DOI when Crossref knows the book. With `GOOGLE_BOOKS_API_KEY` set, a book both lack — or hold only romanised, which is how they hold Chinese, Japanese and Korean books — is completed from Google Books |

Requests carry the identifier and the client name `miraleaf` (NCBI asks tools to name themselves; no e-mail address is sent), nothing about the user. NCBI's requests go out one at a time, a third of a second apart (its limit without an API key is three a second). Answers are cached for a week. Google Books is asked only when the server has a key (`GOOGLE_BOOKS_API_KEY`): without one its volumes API answers 429 (checked 2026-11-22, twice). From some networks Open Library cannot be reached (it was unreachable without a proxy from the development machine, while NCBI and Crossref answered): an ISBN is then found only if Crossref has the book, and the error says the service was unreachable, not that the book does not exist.

The clipper reads PMC pages like any page with `citation_*` tags and keeps their `citation_pmid`; on a PubMed page the address gives the PubMed id. Book and chapter pages (`citation_isbn`, `citation_inbook_title`) become books and chapters.

**Importing a file.** The MCP tool `library_import_references` accepts decoded text in the following formats. The local tool `library_import_reference_file` reads files from a configured folder.

| Format | Files | Notes |
|---|---|---|
| RIS | `.ris` — Zotero, EndNote, Mendeley, Crossref, publishers' "Download citation" | start and end page in `SP`/`EP` or both in `SP`; `SN` is an ISBN only when it checks out; `AN` is a PubMed id when the record says it is PubMed's; Crossref's `GENERIC` with an ISBN is a book |
| EndNote tagged | `.enw`, `.txt` — EndNote's export; what CNKI / 知网 exports as "EndNote" | a record runs from one `%0` to the next (CNKI leaves blank lines inside abstracts); several people on one `%A` line are split; a thesis's school is taken from `%I` or `%J`; CNKI's record links with a session token are dropped, its DOI links kept |
| EndNote XML | `.xml` — EndNote, Zotero | with or without EndNote's `<style>` wrappers |
| MEDLINE | `.nbib` — PubMed's "Citation manager" | full names from `FAU`; the same record through the file and through the lookup is the same item |
| BibTeX | `.bib` | nested braces, quotes, `#` joins, `@string` macros; accents and commands become plain text (`M{\"u}ller` → Müller; math in `$…$` is left alone); an entry keeps its key as the citation key unless another item of the collection has it or the key has characters the library does not allow |

The format is told from the content, not the file's name. Text is read as UTF-8, else UTF-16 by its mark, else GBK or Windows-1252 by the look of its bytes (older CNKI and 万方 exports are GBK). Records are saved one by one through the same door as every item (`library.importFile` → `save`): one that the collection already holds is updated — fields it lacked are filled in, nothing anyone wrote is overwritten — and the answer counts `added`, `existing` and `skipped` with the reason (`untitled`, `limit`, `too-many`, `invalid`). Keywords become tags (at most 12 per record). Names in Chinese, Japanese and Korean keep their order; a title in one of those scripts sets `language` when the record does not.

Limits are 6 MB per local file, up to 7 million characters per MCP request within the 8 MB request limit, and 5,000 saved records per export. Imports are paced, with one text import at a time per person. The destination requires editor access. The response includes counts and samples, and reports records skipped because of capacity limits.

**BibTeX out.** The entry follows the type: `@article` (journal, volume, number, pages), `@book` (publisher, address, edition, isbn), `@incollection` (booktitle, editor, pages, publisher), `@inproceedings`, `@phdthesis` / `@mastersthesis` (school; master's when the degree says so), `@techreport` (institution, number). `pmid` and `isbn` are written as fields. Without a type the entry is guessed from the venue as before.

Agents: `library_add` takes `pmid` and `isbn` beside `arxiv` and `doi`, and looks a PubMed or PMC link up.

Code: `shared/ris.js` (the five readers, `parseCitations`), `shared/capture.js` (`normalizePmid`, `normalizePmcid`, `normalizeIsbn`, `fromPubmedXml`, `fromOpenLibrary`, the book fields of `fromCrossref`, `toBibtex`), `lib/library.mjs` (`resolve`, `importFile`), `lib/ordinary/handlers.mjs`. Tests: `test/library-import.test.mjs` with `test/fixtures/library-import/` — made-up records in the shape of the services' answers and of the exports of Crossref, Springer, PubMed and CNKI.

Historical parser and interface checks (2026-11-22, before import moved to MCP): the node tests and `e2e/scratch/library-import.mjs` in Chromium and WebKit (a `.ris` imported twice, a book's and a chapter's form, a PubMed id and an ISBN in the add box against the real services, a GBK-encoded CNKI export in the Chinese interface, `.nbib`, `.bib`, the collection's BibTeX); `e2e/scratch/library-import-live.mjs` (PubMed, the PMC converter, Open Library and Crossref once each: the recorded answers still have today's shape). Not checked: a PubMed page in the clipper (PubMed refuses headless browsers; its `citation_authors` tag is handled as it is known to be written, not as recorded), files exported by EndNote and Zotero themselves (the samples follow their formats), 万方 and 维普 exports.

**Behind a proxy.** The lookups go through the proxy the server's environment names (`HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`; `lib/net.mjs`). Node's own `fetch` ignores those unless it is started with `NODE_USE_ENV_PROXY=1` on Node 24, so a server on a network that only reaches these services through a proxy — Open Library from mainland China, for one — failed every lookup without saying why. An `http://` proxy is used (CONNECT for https); a SOCKS proxy is not.

**For GB/T 7714.** The BibTeX the library writes carries `langid` (`chinese`, `english`, …) when the item's language is known, and `urldate` (the day it was saved) on web pages and posts: gbt7714 prints "等" or "et al." by the first, and the access date of an `[EB/OL]` entry from the second (checked against gbt7714-numerical in TeX Live 2022).

**Real exports.** The readers were checked against files as databases and reference managers write them (RIS, Refer/BibIX, EndNote XML, MEDLINE, BibTeX; 164 entries). That found and fixed: a line separator (U+2028) inside a Taylor & Francis title cutting the title off; `A1` and `AU` authors out of order when a file mixes them; the RIS types `CLSWK`, `SER`, `GOVDOC`, `STAND`, `ENCYC`, `DICT`; Refer records without a `%0` line; ERIC's MEDLINE export (no PMID, full names, theses and reports); `\dh`, `\th` and their kin in BibTeX. The quirks are kept in synthetic fixtures that reproduce those layouts (`test/fixtures/library-import/*-style.*`, `mixed-author-tags.ris`, `refer-untyped.txt`). What still differs from Zotero: a record with no title of its own is skipped and reported, where Zotero keeps it.

Known limits: Chinese books are thin in both catalogues (Open Library often has a romanised or an empty record: a Chinese title comes back in pinyin, as "Shi li suan fa jiao cheng"); a citation key takes a Chinese first author's family name in pinyin from a table of common family names (`shared/surnames.js`: 张三 → `zhang2014`; a name the table lacks still gives `anon2014`, to be edited); two works with one title and no identifier are told apart by first author and year; a first author in Chinese characters answers to the family name in pinyin as well (张三 and "Zhang San" are one entry), by the same table, so a family name the table lacks still makes two entries; a title with TeX math does not survive the BibTeX export (`$` is escaped, as before).

## Next

- Citing a page from the reader (the PDF's page labels give the printed number), merging duplicate items, and a word list for abbreviating journals the venue table does not know.
- An AI pass over a whole collection (suggest concepts for every item not yet linked) and concept merging (aliases).
- Link claims in the project ontology to library papers.
- A Firefox build of the clipper (it uses only WebExtension APIs).
