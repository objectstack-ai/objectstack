---
'@objectstack/spec': patch
'@objectstack/runtime': patch
---

fix(runtime): an action stopped at its time limit says in the reader's language whether anything was saved

Clause-②: yes (widening)
Metadata-protocol: none

An action that ran past its time limit answered `500 INTERNAL_ERROR` with one English sentence that named it by its machine name. It now answers one of two codes, still at 500, with a `userMessage` in the reader's language (all eleven platform languages) that names the action by its label:

- **`ACTION_TIMED_OUT`**: "“Post receipt” took too long and was stopped. Nothing was saved. Please try again." Answered only when the action is the one that was called, not one that a handler or a hook ran inside it, every write it asked for was in a `ctx.api.transaction()` it had opened and not committed, and it had sent no mail and no timeline entry.
- **`ACTION_OUTCOME_UNKNOWN`**: "“Post receipt” took too long, and its result is not known. Check the record before you try again." Answered when it wrote outside a transaction of its own, when its commit had gone out, or when it had called `ctx.email.send` or `ctx.activity.append`. Answered as well for an action that a handler or a hook ran inside the one that was called, for what ran it may have written before.

`message` stays the English sentence for developers, with the machine name and the limit, and now ends by saying whether what the action wrote may be stored. A client that recognised a timed-out action by `INTERNAL_ERROR` and that sentence should read the code instead. The time limits, `OS_SANDBOX_WALL_CEILING_MS`, the answer to a lock waited for too long (`LOCK_CONFLICT`), and the timeouts of hooks and jobs are unchanged.
