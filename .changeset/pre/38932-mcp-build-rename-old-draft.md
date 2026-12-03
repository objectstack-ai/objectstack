---
'@objectstack/skills': patch
---

docs(skills): the `objectstack-mcp-build` skill says a save repaired under a new name leaves the old-name draft, and the hand-over reports drafts as `list_drafts` judges them

Clause-②: no
Metadata-protocol: none

A refusal repaired by giving the item a new `name` (a namespace-prefix refusal, for example) saves a second draft and leaves the first one where it was. That old-name draft is still refused, and it blocks the publish of its whole package. The skill's step 4 now says so in its refusals row: the agent discards the old draft with `delete_metadata_draft`, or tells the user plainly that it remains. Step 5 now has the agent report each draft it saved as the closing `list_drafts` judges it, not as a save's reply did, and call a draft publishable, or say it passed a check, only where that verdict says so.

Four restatements are cut from the same two steps: "the whole item" in the refusals row (step 2 already says it), the gloss of `list_drafts`' reply and of `delete_metadata_draft`'s scope (each tool's own description says it), the `verdict: null` row's "do not call it publishable" (the new step 5 rule covers it), and "Console routes where a person reviews and publishes" (the skill's opening paragraph says it). One eval case is added for the rename repair. No code path changes.
