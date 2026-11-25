---
name: verify
description: "Checking the references: are they real and right, and do cited papers say what the paper claims."
---
# Check the references and what they are cited for

1. `bib_audit`: every .bib entry is looked up where its paper is recorded and held to that record. Call again while `remaining` is above 0. Report per status: `hijacked` (the DOI or arXiv id is another paper's) and `mismatch` (title, authors, year or venue differ) need fixing; for a mismatch, propose the `fix` text in place of the entry with `propose_edit`. `not-found` is not proof of fabrication: list it for the authors and never delete an entry. `unverifiable` entries (Chinese-language works, web pages, a service out of reach) are for a person to confirm in the Refs panel.
2. `citation_contexts` with `unchecked_only: true`: each citation with its sentence and, per key, the library item that holds the work (`itemId`).
3. Work through them in small batches (about ten citations); when you can start helpers with a fresh context, give each one batch, so that none drifts into matching on titles. For each: read the cited work itself — `library_pdf_text` on its `itemId` where you have it, the pages near what the sentence is about — then `citation_record` with the verdict, the passage it rests on (`quote`, `page`) and the text you read (`pages`), which the quote is checked against. Only the abstract at hand: verdict `abstract-only`. Never judge from memory.
4. `unsupported` and `partial` become comments on the sentence for the authors (say in `note` what the work does say). Do not change or remove a citation yourself.
5. Report: how many citations were checked, which are in doubt (file, line, key, why), and what is left unchecked.
