---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: refuse a hook condition that reads through a reference field

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skill or doc teaches a hook condition that reads through a reference field, and the finding carries its own repair

<!-- adr-0087: registered hook-condition-reference-traversal-refused -->

A hook whose `condition` reads THROUGH a reference field of its object (`record.parent.name` on a `lookup`, `record.owner_id.name` on the injected `owner_id`; a `master_detail`, `user` or `tree` field, and the injected `created_by`, `updated_by`, `organization_id` and `owning_business_unit_id`, too), on the `record` or `previous` root and in any spelling (`.?`, `[]`, `has()`), is now an error finding (`expression-invalid` at `hooks[N].condition`) in `os validate` / `os build` / `os lint`, and the runtime publish gate refuses the `hook` write with 422 `INVALID_METADATA`, in a single-item publish and in a `publish-drafts` batch alike. The finding names the hop and the field type.

Until now the hook published and then refused every create and update that set the reference with `HookConditionError` "No such key": the condition gate binds the record alone and loads no related record (only a `validations[]` rule's `condition` and a formula field read one hop through a reference), so the read faulted, and a hook condition that cannot be evaluated aborts the write.

Still accepted: a read of the reference as a value (`record.parent == 'acc_1'`, `record.parent != null`), and a hook on read events only (the read-event rule judges it). A hook on `object: '*'` is judged against the injected reference columns every object carries (`record.owner_id.name` there is refused the same way); its read through a reference only some object declares is still accepted.

Fix: gate on a column the object declares, or compare the reference itself (it holds the id); to decide on the related record, drop the condition and read the record in the hook's handler, returning early when it does not match. Stored metadata is not rewritten or refused at boot; the next publish of such a hook is refused with the fix named.
