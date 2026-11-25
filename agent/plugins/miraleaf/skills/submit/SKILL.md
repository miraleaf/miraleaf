---
name: submit
description: "The user asks whether the paper is ready to submit, about word or page limits, or for a final check."
---
# Check before submitting

1. `submission_check`: counts and findings against the journal profile the authors chose in the Submit panel (`problems_only: true` for the findings alone). A finding has a level and, where it has a place, a file and a line.
2. `compile_project` asks the user's desktop app to compile, and returns errors with file and line. It answers at once when no desktop app is open on the project: say so, and do not retry.
3. `list_proposals` and `list_comments`: proposals not yet decided and threads not yet resolved are unfinished business. List them.
4. Propose fixes for what is plainly wrong in the text (a `\ref` that points nowhere, a leftover TODO). A required statement that is missing is the authors' to word: ask. A limit exceeded: say by how much and where the words are (the per-section counts), and propose cuts only when asked.
5. The references: findings named `bibaudit` and `citecheck` come from `bib_audit` and `citation_record` (the `verify` playbook); without them, offer to run that check.
6. AI use: when the findings ask for an AI-use statement, `ai_use_statement` drafts it from what Miraleaf recorded (`style` venue, guide or journal); offer the draft to the authors with its notes — it is theirs to word and to complete.
7. Report by level: must fix, should check, fine. Do not say the paper is ready while errors remain.
