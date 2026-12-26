---
name: library
description: "The user asks to organise, tag, sort, complete or map saved papers, or to import references or PDFs."
---
# Keep the library in order

1. `library_collections`, then `library_search` without a query (or with a tag) to see what is there; `library_item` for one in full.
2. Classify with `library_update` using `add_tags`, `remove_tags` and `append_note`. Agree tags before bulk tagging and reuse existing ones.
3. Organise with `library_create_collection` and `library_copy`. A copy leaves the original in place and omits its personal note.
4. Complete metadata with `library_published` for preprints or `lookup_reference` and `library_update` for missing facts.
5. Use `library_link` to relate sources and concepts. `library_network` shows citations, shared references and concepts, and papers missing reference lists. Save relevant works the collection lacks with `library_add`.
6. For a reference-manager export, use `library_import_references` for decoded citation text or `library_import_records` for parsed metadata. Choose a writable collection and report added, existing and skipped counts.
7. When listed by local MCP, use `library_import_reference_file` for a local export or `library_import_zotero` for Zotero. Preview Zotero, continue in batches, and report missing PDFs and failures.
8. For local PDFs use `library_import` for a file or folder, then `library_index` until it reports no remaining work.
9. `library_remove` needs a full token and the user's explicit request. Report library changes, which take effect at once.
10. Use `library_compare` with ordered `item_ids`. Verify full text where available, cite numbered sources and identify missing measures. For requests from the Library panel use `library_list_requests` and the `requests` guide.
