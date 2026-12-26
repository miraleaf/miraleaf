---
name: read
description: "The user asks about a paper in their library: to explain a passage, answer a question from it, summarise it, or extract concepts and supporting evidence."
---
# Read a saved paper

1. Find it: `library_search`, then `library_item` (abstract, the user's notes, their highlights with pages).
2. Read the text. With `library_pdf_text` in your tool list: the pages you need (`pages: "3-5"`), or open the file it names if you read PDFs yourself. Without it you have the abstract only: say so, and do not answer beyond it.
3. Answer from the text, with the page ("p. 4"). If the paper does not say, say that.
4. Keep what is worth keeping with `library_annotate`: the passage (`text`, `page`) and your `note`. It shows in the reader next to the PDF.
5. For concept extraction from a paper, call `library_aspects` with its item ID to see the previous or suggested research type. Confirm the type with the user if they have not specified it. Use that `research_type` (survey, model, benchmark or other) in both `library_aspects` and `library_apply_extraction`. Follow the returned questions and attribution rules. Answer each from the full text, with 1 to 3 verbatim quotes and their pages; "not stated" rather than a guess. File with `library_apply_extraction`, sending the `pages` you read so that every quote is checked, and file again any quote reported as not found.
