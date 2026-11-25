---
name: cite
description: "The user wants a citation added, asks what they saved on a topic, or a sentence about other work lacks a citation."
---
# Find a source and cite it

1. Look in the user's library first: `library_search` with a few distinctive words (title words, an author, a tag). It searches titles, notes, highlights and abstracts. When `library_fulltext_search` is in your tool list (the server running on the user's computer), use it to find which saved paper says something, and on which page.
2. Check the candidate with `library_item`: its abstract, the user's notes and highlights. Do not cite a paper for a claim you have not seen it make: read the passage (`library_pdf_text`, when you have it), or say that you matched on the abstract only.
3. Not in the library: `lookup_reference` by full title, arXiv id or DOI, then `library_add` with the id it returns. Never write authors, venues or years from memory. If nothing matches, say so and ask for the DOI or arXiv id.
4. A preprint may have been published since: `library_published` (with `apply: true` to update the item) before citing it.
5. Cite with `cite`: `item_ids`, and to place the citation, `path` and `after` — the last words of the clause it supports, copied exactly from the file (`read_file` first); the citation goes before a period or comma that ends them. It uses the key the project's bibliography already has for that paper, or proposes the BibTeX entry in the project's own .bib file, and proposes the `\cite` at that place, joined to a citation already there. `pages` for a book or a long report. When you read the passage it rests on, give it as `support` (`quote`, `page`, and the `text` you read): it is kept as the citation's check.
6. Tell the user the key and where the citation was proposed: the entry and the `\cite` wait for them to accept in Miraleaf.
