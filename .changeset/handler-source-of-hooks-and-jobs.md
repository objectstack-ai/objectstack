---
'@objectstack/metadata-core': minor
'@objectstack/rest': minor
'@objectstack/objectql': minor
'@object-ui/app-shell': patch
---

feat(metadata-core,rest,objectql)!: handler source of a hook and of a job is served to authors, as an action's is, wherever the document is served

Clause-②: yes (narrowing)
Metadata-protocol: semantic — no key and no accepted value changes; who is served the `source` of a `body` narrows.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed and no stored row is rewritten; what narrows is the content of a served document, and a served answer has no stored form to convert -->

**BREAKING** narrowing of every answer that carries a hook or a job: the code of its handler (`body.source`) is served to a caller who holds `manage_metadata` or `studio.access`, and to no other caller. No switch restores it for the others. Read a handler's code, and export a package you mean to install, as a holder of one of the two.

**Handler source is served to authors.** The rule that holds for an action holds for every metadata item whose document carries a handler's code: an action, a hook, a job, and the actions an object carries. Everyone who may read the item is served the rest of it, and the handler runs the same for everyone.

- **Where it holds.** On the `/meta` reads and inside a package answer or export, as for an action. In the rows of the stored metadata tables (`sys_metadata`, `sys_metadata_history`) read through the data API, and in the copy of such a row that the activity stream keeps (`sys_activity`). In a record event of those tables (`data.record.*`), which carries no handler source to any subscriber: a subscriber that needs the code reads the stored row as an author.
- **One rule for every body.** An expression body (`language: 'expression'`) is served like a script body: its `source` to authors.
- **The compliance ledger is not changed.** `sys_audit_log` is the record of what was changed, and this rule does not narrow it: a ledger row about a stored metadata document, where a reader's row scope reaches one, carries what its author changed, the source of a handler included. Grant `view_all_audit_log` as you would grant the reading of that code.
- `@objectstack/metadata-core` exports the one statement of the rule: `HANDLER_SOURCE_PLACES` (where a document of each type carries a handler), `withoutHandlerSources`, `handlerSourceWithheldFrom` and `HANDLER_SOURCE_READ_CAPABILITIES`. A new place in the schema that accepts a script body fails that package's tests until the table names it.

In Studio a hook served without its code reads "Run inline script body" where the code would be, as a script action does in the action preview.
