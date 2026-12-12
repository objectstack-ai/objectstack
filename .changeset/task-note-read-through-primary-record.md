---
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-audit': patch
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/spec': patch
---

feat(plugin-sharing): a member who can read the record a task or a note points at reads that task or note

Clause-②: yes (widening)
Metadata-protocol: none

A task (`sys_task`) and a note (`sys_note`) were read by their creator, by the task's assignee and through a share. A manager who opened an account did not see the follow-ups on it. Now a member who can read the record a task or note points at (`object_name` + `record_id`) reads the task or note too: by id, in lists, in counts and aggregates, through MCP, search and analytics, and in the comment thread on the task. Nothing else changes: only the creator, the assignee and an edit share write it, and nobody but the creator changes or clears the record it points at.

What an operator sees and can do:

- A record that is deleted, or that the member cannot read, gives no read of its tasks and notes: they fall back to creator, assignee and share.
- An external (portal) principal reads no task or note this way.
- A task or note is never read through another task or note, through an object narrowed by an object-scoped read middleware, through an object on another datasource, through an object whose chain of `controlled_by_parent` masters is too deep to compose, or through an object in the legacy `namespace__name` form. Boot names those objects once at `info`; no read is refused for them.
- On a driver that does not declare `supports.readableIdsLeaf` (the in-memory driver), tasks and notes keep the old rule, and boot says so once at `warn`. The SQL drivers declare it.
- `security/explain` on a task or note names the record that admits the row, and answers what the read answers.

For plugin authors: `IObjectQLEngine` gains one optional member, `compilesReadableIdsLeafFor(objectName)`, the engine's answer for whether the driver serving an object compiles a `ReadableIds` leaf. `@objectstack/core` exports the parent enumeration and its classification (`enumerateParentObjects`, `planParentReads`, `parentProbeClassOf`, moved from `@objectstack/plugin-audit`, which keeps its own exports) and `judgePrimaryRecordParents`.
