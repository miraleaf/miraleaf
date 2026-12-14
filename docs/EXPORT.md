# Export

The **Submit** panel's *Export* tab hands a project over in two forms: the source as a `.zip`, and the paper as a **Word document** for journals and co-authors who work in Word.

## Word (.docx)

The file is made in the browser. Nothing is compiled: the converter reads the LaTeX source through the same document model as the Visual view (`shared/texdoc.js`), so it works without the desktop app and without TeX on the server. Code: `shared/docx/` (document → `.docx` bytes, also runs in node), `web/src/export/` (reads the project's files, turns pictures into what Word can embed, starts the download).

Conversion is lossy by nature. What comes out is a document whose text, formulas, tables and references can be edited in Word and restyled with a journal's template — not a copy of the PDF's layout.

### What is converted

| In the source | In Word |
|---|---|
| `\title`, `\author` (with `\and`, `\\`, `\thanks`), `\date`, abstract, keywords | paragraphs in the styles *Title*, *Author*, *Date*, *Abstract Title*, *Abstract*; `\thanks` is a footnote. A date of `\today` is left out |
| `\chapter`, `\section`, `\subsection`, `\subsubsection`, `\paragraph` | *Heading 1–4* with the number LaTeX prints as text in front (`2.1`, `A`, `Chapter 1`, `第一章`); run-in `\paragraph` headings are bold text. The number has the form the class or the paper gives it: IEEEtran's `IV.`, `A.`, `1)` at the head and `IV-A1` in a reference, or what `\renewcommand{\thesection}{\Roman{section}}` asks for |
| bold, italic, `\emph`, small caps, typewriter, underline, super/subscript, `\textcolor`, accents (`\'e`, `\"o`, `\c{c}`, …), quotes and dashes, `\verb` | character formatting; typewriter text has the style *Verbatim Char* |
| `\url`, `\href`, `\doi` | hyperlinks |
| `$…$`, `equation`, `align`, `gather`, `multline`, `eqnarray`, `\[…\]`, `cases`, matrices | Office Math (the equations Word edits). KaTeX reads the formula with the paper's `\newcommand`s and writes MathML, `shared/docx/omml.js` turns it into OMML. Numbered displays carry their number at the right margin; `align` is one equation array, aligned at the `&`, with a number on every numbered line |
| `subequations`, `\tag`, `\tag*`, `\intertext`, `\shortintertext` | lines inside `subequations` share a number and are lettered — (2a), (2b) — and a `\label` of the group is that number; a tag is the label as written, a formula in it (`\tag{$\star$}`) included, in the display and in references to it. `\intertext` cuts the display in two with its words as a paragraph between the parts (the parts are no longer aligned with each other) |
| `\newcommand{\x}[2][default]{…}`, xparse's `O{default}`, `\DeclareMathOperator` and its starred form, `\DeclarePairedDelimiter` (with `*` and `[\big]`) | expanded before the formula is read, in formulas and in the text: KaTeX cannot be told a default argument or a paired delimiter as a macro. A starred operator has its limits below in a display |
| `itemize`, `enumerate`, `description`, nested | Word lists with real numbering; each list restarts, the marker follows the depth as in LaTeX (1. → (a) → i.) |
| `theorem`, `lemma`, … (`\newtheorem`), `proof` | paragraphs with a bold "Theorem 2 (name)." in front, numbered as in the PDF; a proof ends with □ |
| `tabular`, `tabularx`, `longtable`, booktabs rules, `\hline`, `\cmidrule`, `\multicolumn`, `\multirow`, `|` in the column spec | a Word table: rules as cell borders, merged cells, column alignment, formulas and formatting in cells; the caption above or below as in the source |
| `\rowcolor`, `\cellcolor`, `\columncolor`, `\rowcolors` (colour names, mixes like `red!20`, `[gray]`, `[HTML]`, `[rgb]`, `[RGB]`) | cell shading; a cell's own colour wins over its row's, a row's over its column's, as colortbl applies them |
| a `tabular` inside a cell | one column (the usual way to break a line in a cell): its rows are lines of the cell. More columns: a table inside the cell |
| `\rotatebox{90}{…}` or `sideways` around a cell | text that reads upwards in the cell (downwards for 270°), in a row tall enough for it |
| `figure` with `\includegraphics` | the picture at the size it is printed at (from `width=`, `height=`, `scale=` and the picture's own resolution), never wider than the page. PNG, JPEG and GIF are embedded as they are; a PDF figure is drawn at 300 dpi of its printed width |
| sub-figures (`subfigure`, `\subfloat`, `\subcaptionbox`, minipages) | panels side by side in a borderless table, lettered (a), (b) |
| TikZ, pgfplots and other drawings | a picture: TeX's own render when the desktop app or a server with fragment rendering is at hand, otherwise the Visual view's drawing of it (reported as *approximated*); when neither can draw it, a visible `[tikzpicture: …]` line stands in |
| `algorithm` with `algorithmic` / `algpseudocode` (algorithmicx), or `algorithm2e` | the caption between two rules ("Algorithm 1 Title", or "Algorithm 1: Title" for algorithm2e) and one paragraph per line in the style *Algorithm*: the line number in a column of its own, the indent of its nesting level, keywords in bold, formulas as Word formulas, a remark (`\Comment`, `\tcp*`) at the right edge, a rule under the last line. Lines are numbered as TeX numbers them: every *n*-th for `\begin{algorithmic}[n]`, every statement with `linesnumbered`; `end` lines are left out with `noend` and `vlined`; keywords the paper defines (`\SetKwInOut`, `\SetKwFunction`, `\SetKwProg`, `\SetKw`, `\SetKwData`, `\SetKwFor`, `\SetKwRepeat`, `\SetKwComment`, `\renewcommand{\algorithmicrequire}`) print as defined. The reading is `shared/algorithm.js`, without the DOM, for any renderer |
| `verbatim`, `lstlisting`, `minted` | one paragraph per line in the style *Code*, spaces kept |
| `\footnote` | a Word footnote |
| `\label` / `\ref`, `\eqref`, `\autoref`, `\cref`, `\Cref` | the number the PDF shows, as a link to a bookmark at the figure, table, equation, section or algorithm; `\cref` words as cleveref does ("figs. 1 and 2", "eq. (3)") |
| `\cite`, `\citep`, `\citet`, `\citeauthor`, `\citeyear`, natbib's and biblatex's other forms, optional notes | plain text in the document's style: numeric (sorted and compressed when the paper asks for it), author–year, alphabetic labels, whole references for verbose styles, raised numbers for `super` and GB/T 7714 (the page of a GB/T 7714 citation raised behind it, as TeX sets it). No citation fields: journals' Word templates expect text |
| `\bibliography`, `\printbibliography`, `thebibliography` | the cited entries under "References", in the order the style gives (order of citation or by author). With a `.bbl` in the project the list is taken from it word for word. Otherwise it is formatted from the `.bib` files: for **biblatex's styles and GB/T 7714** (the `gbt7714` BibTeX styles and biblatex's `gb7714-2015`) by `shared/bibstyle.js`, the formatter of the Visual view, so the Word list is the list on the page and the one TeX prints; for plain BibTeX and natbib styles in one of three generic layouts — plain, IEEE, author–year (`shared/docx/bib.js`) |
| `\tableofcontents` | a Word table-of-contents field (right-click → *Update Field* in Word) |
| `\listoffigures`, `\listoftables` | a heading and an entry per captioned figure or table: its number, the caption (the short one of `\caption[short]{long}` when there is one), dots, and the page as a field that shows `?` until fields are updated in Word |
| `quote`, `center`, `flushright` | indented or aligned paragraphs |
| page | the paper size of the document; its own margins for a one-column paper, one inch for a two-column one. **Two columns become one**: journals take Word manuscripts in one column |
| fonts, language | Times New Roman with SimSun (宋体) as the East Asian font; in a Chinese document the names are 摘要, 图, 表, 参考文献, paragraphs get a two-character indent, and a line break between two Chinese characters in the source is not a space |

Named styles (*Title*, *Author*, *Abstract*, *Heading 1–4*, *Normal*, *Caption*, *Figure*, *Equation*, *Table Text*, *List Paragraph*, *Quote*, *Code*, *Algorithm*, *Footnote Text*, *Bibliography*, *Table of Figures*) are there so that a journal's look can be applied by changing styles rather than paragraphs.

### The report

After a download the tab lists what did not survive as editable content, by kind, each with the places in the source (click one to go there):

- **drawings as images** — a TikZ picture or plot rendered by TeX, a PDF figure: correct, but a bitmap;
- **drawings approximated** — a drawing the browser made itself because no TeX was at hand: check it against the PDF;
- **formulas kept as source** — KaTeX could not read the formula (a macro from a package it does not know): its LaTeX is in the text, highlighted;
- **not converted** — an environment only TeX can set and nobody could draw, an `\input` of a missing file; an unknown environment whose words were kept without its formatting;
- **pictures missing**, **citations missing**, **unknown commands** (their last argument is kept as text).

### What is left to do by hand

- The layout is Word's: page breaks, float placement and line breaks differ from the PDF, and the single column makes a conference paper longer.
- For a paper on a BibTeX or natbib style the reference list is set by one of three layouts unless a `.bbl` is in the project: plain.bst's (`plain`, `abbrv`, `unsrt`, with titles of articles and papers in sentence case as BibTeX sets them), IEEEtran.bst's, and an author–year one. The first two were compared with TeX entry by entry (nine entries of every common type, 2026-11-23); `acm`, `siam`, `ieeetr` and a journal's own `.bst` are set in the nearest of the three, so their punctuation differs: compile once with the desktop app and upload the `.bbl`, or apply the style in Word. biblatex's styles and GB/T 7714 are set as TeX sets them; `biblatex-chicago` and `apa` in the standard drivers' wording, and inside parentheses a verbose citation keeps its round brackets where biblatex writes square ones.
- Section numbers are text, not Word's automatic numbering.
- Citations and cross-references are text and links, not fields: adding a figure in Word does not renumber them.
- Drawings are pictures. To change one, change the source and export again.
- Table column widths are left to Word (auto-fit); `p{…}` widths are kept. A cell turned by another angle than 90° or 270° is set upright; `\arrayrulecolor` and coloured rules are black.
- `\pageref` and the page numbers of the lists of figures and tables are Word fields that show `?` until fields are updated (select all, F9). `\listofalgorithms` is not exported.
- An algorithm written for another package than `algorithmic`, algorithmicx or `algorithm2e` (or with a `tabular` or a drawing inside) is exported as a picture when TeX is at hand, as source otherwise. The vertical lines algorithm2e draws beside a block are not drawn: the indent shows the nesting.
- The parts of a display cut by `\intertext` are not aligned with each other. A displayed equation written on the same line as the text before it (`… then \begin{equation}`) is read as part of that paragraph by the document model and comes out as source.
- xparse signatures other than an optional first argument followed by mandatory ones (`s`, `d()`, `e{^_}`) and `\DeclarePairedDelimiterX` are not expanded; such formulas fall back to their source.
- EPS figures cannot be drawn by a browser: convert them to PDF.

### Checked

`test/docx.test.mjs` converts the sample paper and two fixtures with every construct above (`test/fixtures/docx/`, and `test/fixtures/docx/ieee/` for a class with numbering of its own: IEEEtran, algorithm2e, sub-equations, coloured and nested cells, the lists), checks the package structurally (`test/docx-check.mjs`: parts, content types, relationships, styles, list and footnote ids, bookmarks, what Word is strict about), reads it back with pandoc when installed (headings, text, lists, table, footnotes, and the formulas, which come back as LaTeX), and, with a TeX distribution, compiles the fixture and compares section, equation, figure and table numbers, citation labels and the reference list with what LaTeX prints.

In Microsoft Word 16 for Mac (2026-11-22): the exported sample paper, the fixture, a two-column IEEEtran paper, the Chinese sample (`templates/zh-article`) and the thesis sample (`templates/thesis`) open without a repair prompt; the pages Word prints from them were looked at. In the browser (Chromium and WebKit, scratch scripts `e2e/scratch/docx.mjs` and `docx-fixture.mjs`): sample paper → Submit → Export → Word with the plot as TeX's render and as the browser's own drawing; an uploaded project with PNG, JPEG, PDF and TikZ pictures.

The second round (2026-11-23). Against TeX (TeX Live 2022): the second fixture compiled with pdfLaTeX — section numbers, references to sections, equation numbers and tags, every line of the algorithm2e algorithm with its number, the entries of both lists (in the test); the algorithm2e example under `vlined`, the default and `noend` (34, 46 and 34 lines, the same lines and numbers); reference lists and citation sentences of `gbt7714-numerical`, `gbt7714-author-year`, biblatex `gb7714-2015` and `gb7714-2015ay` (XeLaTeX; 17 entries each) and of biblatex `numeric`, `authoryear`, `alphabetic` and `verbose` (pdfLaTeX and biber; 11 entries each): every entry of the Word list is in TeX's PDF word for word, hyphenation at line ends aside, and the sentences in the test are the ones TeX printed. Before, the Word export's own GB/T 7714 layout differed from TeX in 12 of the 17 entries. In Word 16 for Mac: the two fixtures, the eight bibliography papers and an English and a Chinese response letter (`responseLetter(…, { format: 'doc' })` → `exportDocx`, as the Revision tab makes it) open without a repair prompt; Word's own counts of pages, tables, fields, footnotes and pictures were read through its scripting interface, and the second fixture, the first fixture's algorithm and both letters were looked at on screen: lists with dot leaders, IEEE headings, (1a) (1b), the tag ⋆, cell colours, the turned cell, the table inside a cell, numbered algorithm lines with the remark at the right edge. Word showed one thing wrong, since fixed: the `▷` of an algorithmic remark was a formula and Cambria Math has no such sign (a box with a question mark); it is a character of the text now. In the browser (Chromium and WebKit, `e2e/scratch/docx-ieee.mjs`): the second fixture, a GB/T 7714 paper (its Word list equal to the list on the Visual page, entry by entry), a biblatex paper, and the response letter downloaded from the Revision tab.

Not checked: Word for Windows, Word Online and WPS; the desktop app's local TeX as the source of drawings (the same code path as the server's, with another URL); very large projects.

## Source (.zip)

`GET /api/projects/:id/zip` — every file of the project as it is.

## Bringing a project in (.zip)

*Upload .zip* on the project list (`POST /api/projects/import`, `lib/archive.mjs`) takes the archive of a project as another editor, a repository or a preprint server hands it out, and reads it as follows.

- **A project inside a folder.** Archives are often one folder named after the project with everything in it, sometimes inside another. The folders around the project go, so that the main file sits at the top and its `\input` and figure paths resolve as they did where the archive came from. A repository whose paper sits in a folder next to its figures, or whose sources name that folder in a path (`\input{paper/intro}`), is one project as it stands.
- **Several projects in one archive.** When the folders at one level each hold a file with `\documentclass` and no sources lie beside them (every project of an account exported at once), each folder becomes a project named after it. Where no more projects may be made, the ones made stay and the answer names the rest (`refused`).
- **The main file and the engine** are found per project: the `\documentclass` file (`main.tex` or `paper.tex` first), and XeLaTeX or LuaLaTeX when its preamble or a `% !TEX program` line asks for it.
- **What is left out.** What a TeX run leaves behind (`.aux`, `.log`, `.synctex.gz`, …) and hidden files are dropped without a word. A `.bbl` is kept only in a project without a `.bib`, where it is the bibliography; beside a `.bib` it is an earlier run's, and TeX would read it before the one BibTeX makes. Files a project does not hold — a type that is no source, figure or font (`.docx`, a `latexmkrc`), a name a project path cannot have (a colon, a leading hyphen) — and loose files beside the projects' folders are left out and listed in the answer (`skipped`, `skippedCount`); the project list shows them.
- An archive with a path that leaves it, with a special file, or without any `.tex` file is refused whole. Limits: 80 MB uploaded, 64 MB unpacked, 500 files a project.

What does not come with an archive is whatever its source kept outside the files: history, comments, who had access, a reference manager's connection.

Checked (2026-12-10; `test/import-archive.test.mjs`; scratch `e2e/scratch/import-archives.mjs`, Chromium and WebKit, both languages): archives made for the test in these shapes — a project at the top, in a folder, three projects with a JSON file beside them, a `.bbl` without its `.bib`, names a project cannot have — uploaded, drawn on the Visual page (title, sections, a figure, a table, an equation, numbered citations and the reference list) and compiled by the desktop compiler with the local pdfLaTeX. Not checked: an archive exported by any other editor itself (the shapes are from their descriptions), XeLaTeX on the imported Chinese project, archives near the size limits. A project that has only a `.bbl` compiles with its references, but the Visual page reads `.bib` files only: its citations are numbered there and no reference list is drawn (scratch `e2e/scratch/import-bbl.mjs`, Chromium).
