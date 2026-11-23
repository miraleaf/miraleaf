# Revision rounds

A journal answers a submission with a decision letter: an editor's note and each reviewer's report. The authors send back three things — the revised manuscript, a copy of it with the changes marked, and a letter that answers every point. Miraleaf keeps the three together in the **Submit → Revision** tab of a project.

## A round

1. **Save the version that was submitted** (History → name it). The round compares against it.
2. **Paste the decision letter** and press *Split*. The text is cut into reviewers and points along the letter's own headings and numbering (`shared/revision.js`, `parseReviews`):
   - reviewer headings: `Reviewer #1:`, `Reviewer 2 (Remarks to the Author):`, `Referee: 1`, `Comments from Reviewer 2`, `审稿人1：`, `审稿专家二意见：`, `审稿意见一`; an editor's part (`Associate Editor`, `Editor's comments:`, `编辑部意见：`) becomes points labelled `E.n`;
   - points: `1.` `1)` `(1)` `1、` `（1）`, `Comment 1:`, bullets; a number only starts a point when it continues the list (a line starting with "2020." does not); `Major comments` / `Minor comments` / `主要问题` headings are kept as the point's section;
   - a report without any numbering is one point per paragraph; a text without any reviewer heading is one reviewer's report;
   - what precedes the first report is kept as the editor's letter.

   The split is shown before anything is stored: points can be edited, removed, or joined with the previous one, and reviewers renamed. A point can also be added or removed later.
3. **Import.** Each point gets a label (`R1.3`: reviewer 1, point 3) and a **comment thread** — an ordinary thread, anchored nowhere, whose first line names the point. Everything threads can do applies: replies, `@agent`, resolving.
4. **Work through the points.** For each one:
   - write the response in the box under it (saved when the box loses focus);
   - or hand it to the agent (the robot button, or *Draft with agent* for every point without a response): the agent finds the passage, proposes the change with `propose_edit` answering the point's thread, and files the response with `revision_respond`. A person accepts or rejects the proposal as always. The response is written as it will stand in the letter once the proposal is accepted ("We have added …"), not as a plan: the point shows how many of its proposals are still open, and a warning mark when one was rejected and nothing was accepted for it, which is when the response has to be read again. A point that needs a new experiment or the authors' decision gets a response that says what will be done, and no change.
   - When a proposal that answers the point's thread is accepted, the thread is resolved and **what was accepted is recorded** (`proposal_changes`: file, nearest section heading, the passage before and after — in a `.tex` file the sentences the change touches, whole, since the lines of a diff start and stop mid-sentence; the lines themselves for a table, an equation, a list item and for other files). The point shows it, and the letter quotes it.
   - Authors also revise by hand. *Quote a change* on a point lists what changed in the paper since the submitted version, hunk by hunk, and puts the one picked under the point; any quoted change can be taken off again.
5. **The response letter** is written from the round at any time: every point, the response, the recorded changes. Formats: `.tex` (a complete document that compiles on its own — reviewer text is printed as written, whatever characters it contains; a Chinese round uses `ctexart` and XeLaTeX), `.md`, `.txt` (for a submission system's text box), `.docx` (converted in the browser by the Word exporter, docs/EXPORT.md), or *Copy*. Opening and closing paragraphs are edited under the letter row. The letter is in the language of the reviews.
6. **The marked-up manuscript** (below).

Several rounds (R1, R2 …) can exist; the tab shows the one selected.

## The marked-up manuscript

*Build* compares the submitted version with the paper as it is now (or with another saved version) and produces a PDF with deletions struck out in red and additions underlined in blue. It needs the **desktop app**: the server never compiles a paper. The desktop app

- syncs the saved version into a build directory of its own next to the project's (only files it does not have yet are fetched; the directory is a cache, removed after a week without use);
- folds each side's `\input`, `\include`, `\subfile` and `\import` files into its main file (by TeX's own rules for these commands, in code of the app's that reads only files inside that side's build folder — latexdiff's `--flatten` would read `\input{../../…}` from anywhere on the computer), runs `latexdiff` over the two, and writes the marked source next to the new main file (figures and the bibliography are the new version's);
- compiles it like the paper itself — same engine, same sandbox — under a separate job name, so the project's own PDF and SyncTeX data are untouched;
- uploads the PDF to the round, where every member can download it.

latexdiff's markup inside formulas and around citations is where its output most often fails to compile, so it is tried in up to three strengths and the first that compiles without errors is kept (the round says which):

| Mode | What is marked |
|---|---|
| every change marked | words, and changes inside formulas |
| formulas marked whole | words; a changed formula is shown old and new, not marked inside |
| text marked only | colour and font only, formulas and figures left alone |

If none compiles cleanly, the attempt with the fewest errors is kept and flagged "compiled with errors".

**Chinese, Japanese, Korean.** latexdiff compares word by word and takes a word to be what stands between spaces, so in a text without spaces one changed character would strike out the whole sentence — and ulem's underline does not break lines inside CJK text, so marked passages run into the margin. For a CJK document (it loads ctex / xeCJK / CJKutf8, or much of its text is CJK) the desktop app compares copies of both sides in which the body text is cut into words (`Intl.Segmenter`; labels, citation keys, file names, formulas, verbatim material and comments are left alone), takes the separating spaces out of the result, and under XeLaTeX draws the marks with xeCJK's own underline and strike-out (`desktop/marked.mjs`). With another engine a CJK document is marked by colour and font only.

`latexdiff` ships with TeX Live and MiKTeX. With the TinyTeX that Miraleaf manages it is installed on first use, as are the packages the marks need. Checked on a fresh TinyTeX (macOS, 2026-11-22, the Electron app with nothing but that TinyTeX on its PATH): the first *Build* of the sample paper installed `latexdiff` 1.4.0, `ulem`, `pgfplots` and `pgf` and gave a fully marked PDF; a Chinese `ctexart` paper first installed `ctex`, `xecjk`, `zhnumber`, `cjk` and the Fandol fonts for its own compile (about five minutes, most of it the fonts), then `l3experimental` and `accsupp` for the marks. The button names the package being fetched meanwhile (docs/DESKTOP.md). When the computer also has another TeX on its PATH, that one's `latexdiff` is used.

## Accepting several proposals on one file

A round's proposals often touch one file in several places, and are accepted one after another. Accepting a proposal merges it with what the file has become since the proposal was made (`applyLocalEdit`, shared/paper-collab.js): changes on different lines never conflict, wherever they are; changes that meet on the same lines are merged word by word when they change different words, and only two changes to the same words — or to words next to each other — are left open as a conflict. (Before 2026-11-23 the merge compared one range per side, from the first changed line to the last, so a proposal between two accepted ones was refused.)

## For agents

The tool layer (docs/SDK.md, docs/AGENT.md) has four tools; the built-in agent and outside agents use the same ones:

| Tool | Role | |
|---|---|---|
| `revision_points` | viewer | the open round (or `round_id`): points with label, text, thread `comment_id`, response, open proposals, accepted changes |
| `revision_respond` | editor | write the response to a point (`point: "R1.3"`) |
| `revision_import` | editor | start a round from a decision letter's text |
| `revision_letter` | viewer | the letter as `md`, `tex` or `txt` |

Changing the paper stays what it is everywhere else: `propose_edit` with `comment_id` set to the point's thread.

## HTTP

`GET/POST /api/projects/:id/revisions`, `GET/PATCH/DELETE …/revisions/:rid`, `POST …/revisions/:rid/points`, `PATCH/DELETE …/revision-points/:pid`, `GET …/revisions/:rid/changes`, `POST …/revision-points/:pid/changes`, `DELETE …/revision-points/:pid/changes/:cid`, `GET …/revisions/:rid/letter?format=tex|md|txt|doc`, `PUT/GET …/revisions/:rid/marked.pdf`. For the desktop app: `GET …/versions/:vid/manifest` and `GET …/versions/:vid/file?path=`. Editors change a round; viewers read it.

## Limits

- Only changes accepted through a proposal that answers a point's thread are recorded for that point by themselves. An edit typed directly into the paper is quoted under a point when someone picks it (*Quote a change*); it needs the round's submitted version to compare against.
- A recorded change is shown in the letter as plain text, not typeset: commands stripped, formulas exactly as typed, `\ref` and `\eqref` as the number of their target in the manuscript and `\cite` as author and year (the letter is a document of its own and could resolve neither; a label or key the manuscript does not define is printed as it is). Sentences are told apart by their punctuation: an abbreviation that is not in the list ("Fig.", "e.g.", "et al." are) can cut one short.
- The marked-up manuscript does not mark changes in the bibliography or inside figures; a figure that was replaced is the new one.
- latexdiff reads `\input` and `\include`; other ways of pulling in text (`\subfile`, `\import`) are compared only as far as latexdiff follows them.
- A CJK document under LuaLaTeX or pdfLaTeX gets colour-and-font marks only.
- The Word letter (an English one with an editor and three reviewers, quoted changes and formulas, and a Chinese one) was opened in Microsoft Word 16 for Mac on 2026-11-23: no repair prompt, and headings, quoted comments, answers with their formulas and the lists of changes read as in the other formats. In the Word letter the formulas of a quoted change are Word formulas; in the `.tex` letter they are printed as typed, so that a macro of the paper cannot stop the letter compiling.

Checked with the real model (DeepSeek, direct backend, 2026-11-23, `e2e/scratch/revision-live.mjs`): a decision letter with two reviewers and five points on the sample paper, pasted as a journal sends it; one message (*Draft with agent*) → in 36 s and about 39 thousand tokens the agent read the round, proposed four changes under their threads, answered all five points, and for the point asking for five seeds changed nothing and said the runs are still to be done. All four proposals were accepted in turn, two of them on the same paragraph of one file; the letter quoted each change as whole sentences with `Section 2`, `Table 1` and `Eq. (1)`. The first run of that script is what found the merge refusing the fourth proposal, "pending acceptance" in the responses, the editor's sign-off inside the last point, and braces lost from quoted formulas.
