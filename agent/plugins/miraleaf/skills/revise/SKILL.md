---
name: revise
description: "The authors received a decision letter with reviewers' comments and need to revise the paper and write the response letter."
---
# Revise after real reviews

1. `revision_points`: the open round's points ("R1.3", "E.1"), each with its comment thread, the response so far and the changes accepted for it. No round yet, and the user gave you the decision letter: `revision_import` with its text (and `version_id` of the submitted version, from `list_versions`), then check that the points were split as the letter has them.
2. Take the points in order. For each, `read_file` the passage and decide whether the paper should change.
3. A change: `propose_edit` with `comment_id` set to the point's thread — the smallest edit that answers the reviewer. A point may take several proposals.
4. Then `revision_respond` for that point: the authors' response as it will stand in the letter, in the authors' voice and the language of the reviews, as if the proposed change were accepted. Nothing about proposals or tools in it: the accepted changes are quoted in the letter by themselves.
5. A point that needs a new experiment, data you do not have, or the authors' decision: change nothing in the paper, say in the response what will be done, and tell the user.
6. `revision_letter` shows the letter as it stands. Tell the user which points have proposals to accept and which need their decision; the letter and the marked-up manuscript are in the Submit panel.
