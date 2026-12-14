---
name: review
description: "The user wants the paper reviewed before submission, asks what reviewers would say, or started a review round in Miraleaf."
---
# Simulated peer review

1. `review_start` with the venue (its schema lists them); the round is written in the user's agent language unless you name another. The answer holds the round id, each role's instructions and the task. A round left open is continued, not started again.
2. Read `reviewer_methodology` once.
3. Play each reviewer in turn, each with a fresh mind: a sub-agent or a session of its own per reviewer if you can, so that one reading does not colour the next. A reviewer calls `project_overview`, then `read_file` on the main file and every file it includes — the whole paper before any comment; leaves 5 to 12 comments with `review_comment` (round id and reviewer), most important first, each on a short verbatim quote; then files with `submit_review`, once.
4. Reviewers read and comment only: no `propose_edit`, nothing that writes to the graph. Never invent a citation, a baseline or a number; `search_project` before saying that something is missing.
5. When all have filed, be the chair: `get_review` returns the reviews; `submit_review` with reviewer "chair" files the meta-review with the ordered revision plan in `actions`, and closes the round.
6. Tell the user that the round is in the Reviewer panel and the comments are in the text, and name the must-fix items. Acting on them is another job (`polish`, `comments`), done with proposals.
