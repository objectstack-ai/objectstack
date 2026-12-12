---
'@objectstack/formula': minor
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(formula)!: flow and record-site formula verdicts name the read that faults, and say what each site does with the fault

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #40932

<!-- adr-0087: not-required (already-registered flow-condition-mismatch-warning-and-index-mismatch-refused) that entry registers a text or boolean field read by index, record['FIELD'] or previous['FIELD'], ordered or added against a number in a flow condition as taking the type-mismatch verdict its member spelling takes; the optional spellings record[?'FIELD'] and record.?FIELD read the same field through the same index and now take that same verdict, so the entry's surface, replacement and acceptance criteria are this change's -->

**BREAKING** accept-set narrowing, in flow conditions only. No switch restores the old behaviour.

**Now refused (was a warning):** a text field read through an optional record read and ordered against a number, `record[?'title'].orValue('') > 5` or `record.?title.orValue('') > 5`, in a flow whose bare names a node can rebind. It faults every run, as `record.title > 5` does there, and now takes the same `type-mismatch-run-fails` error naming `record.title`. On a record-triggered flow it was an error already; it now names `record.title` too.

**Now accepted (was refused):** a date ordered against a list of date texts, `['2026-01-01'].exists(x, due_date > x)`. The run answers it (the date is compared as its `YYYY-MM-DD` text), so it no longer takes `date-text-ordering`. A list holding a text field (`[title]`) or a number (`[5]`) keeps its finding.

**Now a warning (was an error), in `os validate` / `build` and at the runtime publish gate for a flow:** a date verdict (`date-arithmetic*`, `date-number-ordering*`, `date-text-arithmetic*`, `date-text-call*`) on a non-start node's `config.condition` in a flow typed against an object (a flow whose start node names an `objectName`, or a time-relative sweep). No executor reads that key, so nothing fails there; it takes the warning a type mismatch takes on the same key. The start node keeps the error.

**Same grade, different finding:**

- `title > 5 && due_date + copies > 5` where bare names are unproven or no outcome is declared got `date-number-ordering-run-may-fail` naming `>`; it now gets `date-arithmetic-run-may-fail` naming `due_date`, as `due_date + copies > 5` alone does.
- `previous.notes > 5 && record['title'] == 'x'` named `record.title`; it now names `previous.notes`, the read the run faults on. `notes > 5 && title == 'x'` names `notes`.
- At a record site, an index read now names its field: `record['title'] > 5` carries `record.title` as its reference, as `record.title > 5` does.
- At a record site, `record.title > record.amount && record.due_date + record.copies > 5` takes the `date-arithmetic` finding (its `-fail-closed` arm where the site declares that outcome) naming `record.due_date`, as the arithmetic alone does.

**Wording:** at a record site with no declared fault outcome, the `date-arithmetic`, `date-number-ordering`, `date-text-arithmetic` and `date-text-call` messages said only that the field silently evaluates to null. They now say what each kind of site does, and that the server refuses no write over it: a formula field evaluates to null, and a display condition (a visibility, read-only or formatting condition, an action's visible, disabled or pressed) answers the fixed direction its kind takes on a fault, whatever the record holds. A field's `visibleWhen` shows the field, a field group's `visibleWhen` hides the group, a `uiReadonlyWhen` locks the field, an action's `visible` hides the action and its `disabled` disables it, and a console form can refuse to submit over a faulting field `visibleWhen` or `uiReadonlyWhen`. At a sharing rule condition, `date-arithmetic`, `date-text-arithmetic` and `date-text-call` now say the condition compiles to a query filter that cannot lower it, and prescribes a date written as text, instead of the null sentence.

Fix: compare text with text (`record.title > '5'`), or convert (`size(record.title) > 5`); for a date, `daysBetween(a, b)` for a span in days and `addDays(d, n)` to shift it.
