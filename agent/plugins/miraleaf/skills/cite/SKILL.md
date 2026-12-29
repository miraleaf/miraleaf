---
name: cite
description: "The user wants a citation added, asks what they saved on a topic, or a sentence about other work lacks a citation."
---
# Find a source and cite it

1. Use `library_search` with title words, author or tag. In a project, also use `project_only: true` for linked collections, folders and subscriptions. If available, use `library_fulltext_search` to locate passages and pages in local PDFs.
2. Check the abstract and any available notes with `library_item`. Verify the claim in the passage with `library_pdf_text` when available. Disclose when only the abstract was checked.
3. Not in the library: `lookup_reference` by full title, arXiv id or DOI, then use the verified entry. Use `library_add` only when authorized and available. Never write authors, venues or years from memory. If nothing matches, say so and ask for the DOI or arXiv id.
4. Prefer the published proceedings or journal version, including in inline references. Verify title, authors, year and venue with `library_published` when available or `lookup_reference`. Check pages and claims against that version. Preserve keys. If unresolved label the preprint and report uncertainty. Only update a saved item when asked.
5. Cite with `cite`: `item_ids`, and to place the citation, `path` and `after` — the last words of the clause it supports, copied exactly from the file (`read_file` first); the citation goes before a period or comma that ends them. It uses the key the project's bibliography already has for that paper, or proposes the BibTeX entry in the project's own .bib file, and proposes the `\cite` at that place, joined to a citation already there. `pages` for a book or a long report. When you read the passage it rests on, give it as `support` (`quote`, `page`, and the `text` you read): it is kept as the citation's check.
6. Tell the user the key and where the citation was proposed: the entry and the `\cite` wait for them to accept in Miraleaf.
