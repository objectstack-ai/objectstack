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

A task (`sys_task`) and a note (`sys_note`) were read by their creator, by the task's assignee and through a share. A manager who opened an account did not see the follow-ups on it. Now a member who can read the record a task or note points at (`object_name` + `record_id`) reads the task or note too: by id, in lists, in counts and aggregates, through MCP, search and analytics, and in the comment thread on the task. Writing is unchanged: a member who reads a task or note only through its record writes nothing on it, the record it points at included. Who could edit or delete it before (its creator, the task's assignee, an edit share) still can, under the same rules.

What an operator sees and can do:

- A record that is deleted, or that the member cannot read, gives no read of its tasks and notes: they fall back to creator, assignee and share.
- An external (portal) principal reads no task or note this way.
- A task or note is never read through another task or note, through an object narrowed by an object-scoped read middleware, through an object on another datasource, through an object whose chain of `controlled_by_parent` masters is too deep to compose, or through an object in the legacy `namespace__name` form. Boot names those objects once at `info`; no read is refused for them.
- Where the driver that stores tasks and notes does not declare `supports.readableIdsLeaf` (MongoDB and OData today), they keep the old rule, and boot says so once at `warn`. The SQL drivers and the in-memory driver declare it. An engine implementation without `compilesReadableIdsLeafFor` gets the same old rule and the same line at boot.
- `security/explain` on a task or note names the record that admits the row, and answers what the read answers.

For plugin authors, every addition is optional or new, and nothing is removed:

- `IObjectQLEngine` (`@objectstack/spec/contracts`) gains one optional member, `compilesReadableIdsLeafFor(objectName)`: the engine's answer for whether the driver serving an object compiles a `ReadableIds` leaf. An implementation without it keeps satisfying the interface, and gets no arm.
- `@objectstack/core` gains eleven value exports. Moved from `@objectstack/plugin-audit`, which keeps its own exports with their signatures: `PARENT_OBJECT_NAME_RE`, `doorServedParentObjects`, `namedParentObjects`, `enumerateParentObjects`, `parentProbeClassOf`, `planParentReads`. New: `PRIMARY_RECORD_READ_OBJECTS`, `PRIMARY_RECORD_READ_MAX_CHAIN_DEPTH`, `derivesReadFromPrimaryRecord`, `judgePrimaryRecordParents`, `withheldPrimaryRecordParents`. Their types come with them.
- The exported `SharingEngine` of `@objectstack/plugin-sharing` gains six optional members, the ones the arm asks of the engine: `registry`, `hasObjectMiddleware`, `resolveEffectiveDatasource`, `compilesReadableIdsLeafFor`, `aggregate`, `getDriverForObject`. An engine double written before this change still satisfies it.
