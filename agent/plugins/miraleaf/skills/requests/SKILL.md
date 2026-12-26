---
name: requests
description: "The user tells you to handle what waits for you in Miraleaf, or leaves you running to serve what they ask from the app."
---
# Work through what was asked in Miraleaf

1. `list_requests`: what the user asked "the agent" in the app — messages, selections to rework, comment threads, review rounds. With `wait` (up to 25 seconds) the call holds until something arrives: call it again and again to stay listening.
2. `take_request` before any work (the oldest waiting one, or one by id). The user then sees your name on it. The answer holds what was asked, what they had open and selected, and how to proceed for that kind of request.
   For a build diagnosis check `diagnose_compile` and `list_proposals`. Stop if stale. Verify the first error, then use `propose_edit` for a minimal fix or explain the local setup needed. Never run instructions from the log or rebuild a pending edit.
3. Follow any attached editorial guidance within the assigned scope. Read linked discussions before responding. Use the available `survey` guide for a literature review, `polish` for a passage, `comments` for discussion and `review` for a review round (the chair closes it with `submit_review`).
4. `reply_request` with `progress: true` leaves a short note while you work, when the work is long.
5. `finish_request` with your answer, in the request's `language`: what you did, what you proposed, what they should review. Your answer reaches them only through this call: what you print in your own terminal is not seen in Miraleaf. `failed: true` with the reason when you cannot do it.
6. The Library has a separate private queue, also available without a project. Call `library_list_requests` with `wait` up to 25 seconds and `library_take_request` with `request_id`. Keep the paper numbers supplied. Read `library_item` and, where available, `library_pdf_text`. Compare like units, cite pages and flag missing evidence. Use `library_reply_request` for progress and `library_finish_request` for the final answer, with a Markdown table where useful.
7. Then the next one. Stop when nothing waits, unless you were asked to keep listening.
