---
"@objectstack/spec": patch
"@objectstack/objectql": patch
"@objectstack/rest": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

Saving a parent together with its lines (`POST /api/v1/batch`) now recomputes the parent's roll-up summaries once per batch, not once per line. Stored rows, answers, totals and who last changed the parent stay as they were, and a hook, a filter or a permission rule that reads the total in the middle of the batch still reads its current value.

What you may notice: the parent's update hooks, validation, audit entry and live-update event run once per recompute, where they ran once per line; and when the recompute itself fails, the batch still rolls back with the same error, which no longer names an operation (`failedOperation`), since it belongs to none. A total that a validation rule or a stored calculated field reads is still recomputed after every line. The `visibleWhen` of a required field counts as such a rule. So a bulk update now refuses a row that leaves empty a required field the earlier rows of the same update made visible, as saving the rows one by one does.

A hook registered in code that runs after a line is saved reads a total that already holds that line.

For hosts that call the engine: `deferSummaryRecompute(callback, { readsCurrent: true })` is the new option behind this. Without it the call works as before, except that deleting a parent inside the callback, after writing its lines, no longer fails.
