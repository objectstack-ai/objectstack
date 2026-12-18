---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: judge a field an extension adds as a declared one, the `_sync_` columns at the rule sites, and reads through an injected lookup

Clause-②: no (narrowing only; one contract-review-tier review owed before the queue)
Metadata-protocol: narrowed
Skills-docs: none — no skills/** text teaches an extension field's predicate, a `_sync_` column in a validation rule or requiredWhen, or a read through an injected lookup

<!-- adr-0087: registered object-extension-field-rules-judged, injected-lookup-hop-judged -->

Three author-time refusals, each of a predicate the runtime already refuses or answers wrongly on every write it faults on, now given by `os validate` / `build` and by the runtime publish gate alike:

- **A field an `objectExtensions` entry adds gets the field-rule verdicts a declared field gets.** Its `requiredWhen`, `readonlyWhen`, `visibleWhen`, `settledWhen`, `uiReadonlyWhen`, each option `visibleWhen` and `conditionalFormatting` condition are judged as on a field the object declares: a bare field reference, an unknown field, a root the slot does not bind, a `parent` read on an object without exactly one master, a read through a reference in `requiredWhen` / `readonlyWhen`, and an unguarded ordering or arithmetic over a nullable column in `requiredWhen`. Located at `object 'T' · objectExtensions[i] · field 'F' requiredWhen`, and refused at the `object_extension` publish door with `INVALID_METADATA` / 422. The registry folds such a field into its target, so the write path evaluated `requiredWhen: 'record.amount > 1000'` with `amount` empty and refused the write, while both doors accepted it.
- **The five `_sync_` provenance columns of a `managedBy: 'synced'` object are judged at the validation-rule and `requiredWhen` sites**, as the flow and hook sites already judged them: a system-context write is not the pull and the engine refuses a `_sync_` column in any write but the pull's, so a row it creates holds `null` in all five; `_sync_run_id` is `null` on a pull no ledger keeps the run of, and `_sync_deleted_at` on every row no delete has marked. An unguarded ordering over one of them refused that write at run time.
- **A validation rule or a formula reading through an injected lookup** (`owner_id`, `created_by`, `updated_by`, `organization_id`, `owning_business_unit_id`) is judged as through a declared lookup: a leaf the target does not declare (`record.owner_id.nmae`, where `sys_user` is in the stack or among the door's objects), and the reference read both through the hop and as a plain value (`record.owner_id != null && record.owner_id.name == 'x'`) or more than one hop deep. The engine serves the hop over the served schema, so the rule refused every write and the formula read null on every row.

Fix: correct the predicate as on a declared field — spell the read `record.FIELD`, guard a nullable column in the same branch (`record.amount != null && record.amount > 1000`), move a read through a reference out of a field rule into a `validations[]` `script` rule, read a field the hop's target declares, and to skip a rule while a reference is empty make it the `then` of a `conditional` rule whose `when` is `record.owner_id != null`. Stored metadata is not rewritten or refused at boot; the next publish of an object or extension carrying such a predicate is refused with the fix named.
