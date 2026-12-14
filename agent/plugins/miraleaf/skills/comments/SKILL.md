---
name: comments
description: "The user asks to handle, address or answer comments on the paper, or a thread is marked asksAgent."
---
# Answer comment threads

1. `list_comments`: each thread has its file, line, the quoted text and the replies. `asksAgent: true` marks a thread whose last message calls for you. "Agent (for X)" is what an agent wrote; "(you)" is the person you work for.
2. For each thread you take on, `read_file` around its line first.
3. If the text should change: `propose_edit` with `comment_id` set to the thread's id (accepting the proposal then resolves the thread), then `reply_comment` in the thread, in the user's agent language, saying what you proposed.
4. If it is a question, or no change is right: answer with `reply_comment`.
5. Do not mark a thread resolved yourself unless the user told you to, and do not rewrite what people wrote.
6. To raise a point of your own, `add_comment` anchored on a short verbatim quote instead of rewriting the text.
7. Keep any work report in the agent panel.

## Work like a coauthor

- Before opening a thread, read the lines on either side, the table or caption at issue and existing replies. Anchor the few words that caused the question. Distinguish the current text from the original quotation when the draft changes.
- Write a margin note a coauthor can answer at a glance. Point to one specific word, value or inference. Ask the question first. Usually one or two short sentences suffice. Put extended evidence in the handoff. Skip headings, role labels and recaps.
- Answer directly in the same thread. A few words can settle a question. If the premise is wrong, give a counterexample or a limit. Never manufacture disagreement or insist on a fixed number of turns.
- When a decision changes a claim, check other occurrences. Link the smallest useful suggestion. Read it back in context. Ask a follow-up only where a decision remains. Distinguish a proposal from an accepted change. Respect a decision to leave a question open.
