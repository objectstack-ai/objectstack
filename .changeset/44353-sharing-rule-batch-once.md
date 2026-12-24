---
'@objectstack/objectql': patch
'@objectstack/spec': patch
'@objectstack/plugin-sharing': patch
'@objectstack/trigger-record-change': patch
---

`POST /api/v1/batch` recomputes a parent's roll-ups once for its lines when the parent has a sharing rule, for the users whom sharing limits too

Until now any sharing rule on an object made a batch recompute the parent after every line for a user who reaches it through sharing, because a rule may read the total and end their access between two lines. Now the sharing plugin tells the engine what the object's rules read. A rule that reads other fields, such as an owner, a region or an approver, no longer holds the recompute at one per line. Neither does a flow that runs after the parent is updated.

Nothing changes where a rule reads the total, a calculated field, `updated_at` or `updated_by`, a field of a related record or a date, or where its criteria cannot be read: the parent is recomputed after each line, and a line after the one that ended the user's access is refused.

What an app can notice: an app's own hook on the parent that sets a field a sharing rule reads, from the total (it names another approver above an amount, say), now ends the user's access when the batch ends. The remaining lines of that one request are saved; before, they were refused.

For plugins: `registerHook` takes an optional `accessReads`, a function that answers the filters and field names the hook decides record access by. A hook on a named object that does not give it counts as deciding by everything, as before. Next to a sharing rule that now includes a `beforeUpdate` hook, since it may set a field the rule reads.

Clause-②: yes (widening)
Metadata-protocol: none
