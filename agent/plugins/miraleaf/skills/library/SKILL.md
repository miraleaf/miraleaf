---
name: library
description: "The user asks to organise, tag, sort, complete or map their saved papers, or to bring PDFs into the library."
---
# Keep the library in order

1. `library_collections`, then `library_search` without a query (or with a tag) to see what is there; `library_item` for one in full.
2. Classify with `library_update`: `add_tags`, `remove_tags`, `append_note`. Agree a small set of tags with the user before tagging many items, and reuse the tags already in use.
3. Sort into collections: `library_create_collection`, `library_copy`. The item stays where it was; a personal note is not copied.
4. Complete items: a preprint with `library_published`; missing authors or a year with `lookup_reference`, then `library_update`. Never fill metadata in from memory.
5. Relate items: `library_link` between sources (cites, extends, discusses, contradicts, related) or from a source to a concept (proposes, uses, builds_on, trained_on, evaluated_on, about).
6. The network: `library_network` shows who cites whom, shared references and concepts, `mostCitedOutside` (works that several papers cite and the collection lacks: candidates for `library_add`) and `withoutReferences` (papers whose reference list was never read).
7. PDFs on the user's computer, only when these are in your tool list: `library_import` for a file or a folder; `library_index` reads new PDFs and stores missing reference lists — call it again while it reports work remaining.
8. `library_remove` needs a token of scope full and the user's explicit request. Report what you changed: unlike edits to the paper, changes to the library take effect at once.
