---
'@objectstack/plugin-sharing': patch
---

fix(sharing): a sharing-rule read keeps paging past a page an `afterFind` hook emptied

Clause-②: yes (widening)
Metadata-protocol: none

The sharing-rule keyset reads (a rule's criteria read, the declared-rule pass across organizations, and the reads of `sys_record_share`) used to stop at the first empty page. `ObjectQL.find` runs `afterFind` hooks on system reads too, so an app hook that dropped every row of one page (a run of 1,000 consecutive matches) ended the read there, and the rows after it were not considered on that pass.

An empty page is now checked against the engine's `count` of the rows past the cursor, which runs no `afterFind` hook. When the count is zero the read is over. When it is not, the same cursor is read again at twice the limit, capped at that count, until rows come back, or until a read covering every counted row is still empty (every remaining row is one the hook drops). The re-read never grows past 16 pages (`KEYSET_HIDDEN_RUN_MAX_PAGES`): a read at that width that is still empty while more rows are counted past the cursor is refused, naming the object and the cursor, so no single read materialises a long hidden run. A count that fails, or that refusal, rejects the read, so the pass revokes nothing. This costs one count at the closing read of every pass, and one more at each cursor a hook emptied.

`SharingEngine` gains an optional `count?(object, options)` member. ObjectQL already has it. An engine without it keeps the previous behaviour and ends on the first empty page.
