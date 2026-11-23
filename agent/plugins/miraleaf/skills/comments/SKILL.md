---
name: comments
description: "The user asks to handle, address or answer comments on the paper, or a thread is marked asksAgent."
---
# Answer comment threads

1. `list_comments`: each thread has its file, line, the quoted text and the replies. `asksAgent: true` marks a thread whose last message calls for you. "Agent (for X)" is what an agent wrote; "(you)" is the person you work for.
2. For each thread you take on, `read_file` around its line first.
3. If the text should change: `propose_edit` with `comment_id` set to the thread's id (accepting the proposal then resolves the thread), then `reply_comment` in the thread, in the thread's language, saying what you proposed.
4. If it is a question, or no change is right: answer with `reply_comment`.
5. Do not mark a thread resolved yourself unless the user told you to, and do not rewrite what people wrote.
6. To raise a point of your own, `add_comment` anchored on a short verbatim quote instead of rewriting the text.
7. Report which threads you answered, which have a proposal waiting, and which you left and why.
