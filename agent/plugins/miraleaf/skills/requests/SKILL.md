---
name: requests
description: "The user tells you to handle what waits for you in Miraleaf, or leaves you running to serve what they ask from the app."
---
# Work through what was asked in Miraleaf

1. `list_requests`: what the user asked "the agent" in the app — messages, selections to rework, comment threads, review rounds. With `wait` (up to 25 seconds) the call holds until something arrives: call it again and again to stay listening.
2. `take_request` before any work (the oldest waiting one, or one by id). The user then sees your name on it. The answer holds what was asked, what they had open and selected, and how to proceed for that kind of request.
3. Do the work as the other playbooks say: a message or a selection is `polish`; a comment thread is `comments`; a review round is `review` (the chair's `submit_review` closes it, not `finish_request`).
4. `reply_request` with `progress: true` leaves a short note while you work, when the work is long.
5. `finish_request` with your answer, in the user's language: what you did, what you proposed, what they should review. Your answer reaches them only through this call: what you print in your own terminal is not seen in Miraleaf. `failed: true` with the reason when you cannot do it.
6. Then the next one. Stop when nothing waits, unless you were asked to keep listening.
