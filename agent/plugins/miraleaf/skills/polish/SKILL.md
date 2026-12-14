---
name: polish
description: "The user asks to polish, shorten, clarify, restructure or translate part of the paper."
---
# Rework a passage

1. Find the passage. `get_user_context` gives what the user has open and selected in Miraleaf: "this paragraph" means that selection. Without one, `search_project` for their words, or `project_overview` for the outline.
2. Read around it with `read_file`: the lines before and after, and what the passage refers to. Never propose from an earlier read: collaborators edit the text while you work.
3. If the passage states results, call `ontology_context` for that file and line, and keep every number and the strength of the wording faithful to what backs it.
4. Lead with what the evidence establishes. Compare alternatives on the same terms. Retain negative findings, uncertainty and exceptions that matter. Avoid work logs, sales language and repetitive headings. For a survey check that the title, abstract, figures and conclusion cover the same scope.
5. Check `list_proposals` for that file. If someone already proposed a change to the same lines, build on it or say why yours differs.
6. Propose with `propose_edit`: `edits` with the exact old text, the smallest change that does the job, one proposal per file. Keep formulas, numbers, `\label` / `\ref` / `\cite` keys and LaTeX structure unless asked otherwise. `preservationChecks` in the answer says whether any of those changed: if you did not mean it, propose again.
7. Tell the user what you proposed and why, in their agent language. They accept or reject each hunk on the page in Miraleaf: say "I proposed", never "I changed".
