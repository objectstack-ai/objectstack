---
'@objectstack/plugin-audit': patch
'@objectstack/cli': patch
---

feat(plugin-audit): a comment thread stores who took part in it, so "threads involving me" is one filter

Clause-②: yes (widening)
Metadata-protocol: none

`sys_comment` gains `participants`, a read-only list of user ids on a thread's top-level comment: its author, the author of every reply at any depth, and everyone any comment of the thread mentions. On a reply it is `null`. "The threads involving me" is now one read: `parent_id: { $null: true }, participants: { $contains: USER_ID }` (element membership on SQLite, PostgreSQL and MySQL).

The platform keeps the list for every caller: a new top-level comment is stored with its author and the people it mentions; after a reply, after an update that names `mentions`, `parent_id` or `thread_id`, and after a delete, the record's discussion is read again and any list that no longer matches is rewritten (a system write that keeps the comment's `updated_at`). The list is the rule the comment panel's "involving me" filter already applies to a record's loaded threads, and the two are pinned equal. A client's value never lands: the create stamp replaces it silently, an ordinary update has it stripped and reported in `droppedFields`, and an update under `preserveAudit` has it dropped. Who a reply notifies is unchanged.

The list is eventually consistent: two replies landing together can leave it one reply behind for a moment, and the keeper re-checks after every write it makes until a pass changes nothing. Each rewrite is a system update the audit writer records (a ledger row and an activity row), and deleting a user removes them from every list that names them.

**After upgrading, run the backfill.** Threads written before this release carry no list, and the filter does not find them until `os migrate comment-participants --apply` writes their lists. Dry run first (`os migrate comment-participants`); it is idempotent, so a second run changes nothing.
