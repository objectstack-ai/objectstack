---
'@objectstack/lint': minor
---

fix(lint)!: judge a wildcard hook's condition that reads through an injected reference column

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skill or doc teaches a wildcard hook condition that reads through a reference column, and the finding carries its own repair

<!-- adr-0087: not-required (already-registered hook-condition-reference-traversal-refused) the entry carries this refusal, its fix and its acceptance check; this change extends it to the wildcard target -->

A hook bound to every object (`object: '*'`, alone or listed beside named targets) whose `condition` reads THROUGH one of the reference columns the platform injects (`record.owner_id.name`, and the same through `created_by`, `updated_by`, `organization_id` or `owning_business_unit_id`, on the `record` or `previous` root, in any spelling) is now refused the way the same read on a named object already is: an error finding (`expression-invalid` at `hooks[N].condition`, located `hook 'H' (*) condition`) in `os validate` / `os build` / `os lint`, and 422 `INVALID_METADATA` from the runtime publish gate, in a single-item `hook` publish and in a `publish-drafts` batch alike.

Until now the wildcard hook published, and then its condition faulted on every object carrying the column wherever the column was set: the condition gate binds the record alone and loads no related record, so a hook condition that cannot be evaluated aborted the write.

Still accepted on a wildcard hook: the object's own columns, a reference column read as a value (`record.owner_id != null`, `record.owner_id == 'usr_1'`), and a read through a reference only some object declares (no single object speaks for all).

Fix: compare the reference itself (it holds the id), or bind the hook to the objects it is meant for and gate on a column they declare; to decide on the related record, drop the condition and read that record in the hook's handler, returning early when it does not match. Stored metadata is not rewritten or refused at boot; the next publish of such a hook is refused with the fix named.
