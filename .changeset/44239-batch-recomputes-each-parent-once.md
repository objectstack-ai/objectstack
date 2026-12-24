---
"@objectstack/spec": patch
"@objectstack/objectql": patch
"@objectstack/rest": patch
---

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) the bulk update judges a row as saving it alone already does; no metadata changes, and stored rows are untouched and stay editable, so there is nothing for an upgrader to migrate -->

Saving a parent together with its lines (`POST /api/v1/batch`) now recomputes the parent's roll-up summaries once per batch, not once per line. Stored rows, answers, totals and who last changed the parent stay as they were, and a hook, a filter or a permission rule that reads the total in the middle of the batch still reads its current value.

What you may notice: the parent's update hooks, validation, audit entry and live-update event run once per recompute, where they ran once per line; and when the recompute itself fails, the batch still rolls back with the same error, which no longer names an operation (`failedOperation`), since it belongs to none. A total that a validation rule or a stored calculated field reads is still recomputed after every line; the `visibleWhen` of a required field counts as such a rule. So is a total on an object that has a sharing rule, when record sharing limits what the saving user can see, because the rule may read the total.

**BREAKING** for a bulk update (`updateMany`, a grid edit) of child rows, where a `required` field has a `visibleWhen` that reads the parent's roll-up. Two updates that were stored are now refused, as saving the rows one by one always refused them; ruling 6928862195 (B) promises the same answer in a bulk update.

- The field is on the child object, and earlier rows of the update make the total show it: a later row that clears the field, or that moves to this parent with the field empty, is refused with `VALIDATION_FAILED`. A row whose field was already empty under the same parent is still accepted. The fix for a caller: fill the field in that row.
- The field is on the parent, is empty, and a total on the way through the update shows it, even if a later row hides it again: an atomic update is refused with `ERR_SUMMARY_RECOMPUTE`. The fix for a caller: fill the parent's field first.

A hook registered in code that runs after a line is saved, and reads the total while earlier lines of the batch are waiting, finds its own line already in it. For the first line it does not.

For hosts that call the engine: `deferSummaryRecompute(callback, { readsCurrent: true })` is the new option behind this. Without it the call works as before, except that deleting a parent inside the callback, after writing its lines, no longer fails.
