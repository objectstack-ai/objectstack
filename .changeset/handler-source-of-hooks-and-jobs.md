---
'@objectstack/metadata-core': minor
'@objectstack/rest': minor
'@objectstack/objectql': minor
'@objectstack/plugin-audit': minor
'@object-ui/app-shell': patch
---

feat(metadata-core,rest,objectql,plugin-audit)!: handler source of a hook and of a job is served to authors, as an action's is, wherever the document is served

Clause-②: yes (narrowing)
Metadata-protocol: semantic — no key and no accepted value changes; who is served the `source` of a `body` narrows.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed and no stored row is rewritten; what narrows is the content of a served document, and a served answer has no stored form to convert -->

**BREAKING** narrowing of every answer that carries a hook or a job: the code of its handler (`body.source`) is served to a caller who holds `manage_metadata` or `studio.access`, and to no other caller. The stored rows, the activity rows and the record events named below narrow the same way for an action and for the actions an object carries. No switch restores it for the others. Read a handler's code, query the activity stream by its text columns across objects, and export a package you mean to install, as a holder of one of the two.

**Handler source is served to authors.** The rule that holds for an action holds for every metadata item whose document carries a handler's code: an action, a hook, a job, and the actions an object carries. Everyone who may read the item is served the rest of it, and the handler runs the same for everyone.

- **Where it holds.** On the `/meta` reads and inside a package answer or export, as for an action. In the rows of the stored metadata tables (`sys_metadata`, `sys_metadata_history`) read through the data API. In a record event of those tables and of the activity stream (`data.record.*`), which carries no handler source to any subscriber: a subscriber that needs the code reads the stored row as an author.
- **The activity stream.** A row of `sys_activity` written for a stored metadata item keeps who, when, which item and which action. Everyone but an author is served it without the item's body and without its `summary`, unless the row itself names a type whose document carries no handler (a view, a permission set, a flow). A row that records a change names no type, so the change of any stored item, a view's included, is served that way. A row about any other record is served as before. Those callers may not query the stream by `summary` or `metadata` (403) unless the query names the other objects it is about by equality on `object_name`, whatever rows it would match; a search whose columns the server chooses then leaves the two columns out. Listing the stream without those columns in the question is unchanged.
- **One rule for every body.** An expression body (`language: 'expression'`) is served like a script body: its `source` to authors. A `body` that is not a script body at all (a text, a list) is served to authors only, whole.
- **The compliance ledger.** `sys_audit_log` is not part of this change: its rows are served as before.
- `@objectstack/metadata-core` exports the one statement of the rule, seven names: `HANDLER_SOURCE_PLACES` (where a document of each type carries a handler) and `carriesHandlerSources`; `HANDLER_SOURCE_READ_CAPABILITIES` and `handlerSourceWithheldFrom` (who is an author); `withoutHandlerSources`, `withoutHandlerSourcesOfAnyType` and `withheldHandlerSources` (a document as everyone else is served it, and what was left out). A new place in the schema that accepts a script body fails that package's tests until the table names it.

In Studio a hook served without its code reads "Run inline script body" where the code would be, as a script action does in the action preview.
