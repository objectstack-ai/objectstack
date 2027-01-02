---
'@objectstack/spec': minor
'@object-ui/core': minor
'@object-ui/plugin-grid': minor
'@object-ui/app-shell': minor
---

feat(ui): a date asked for in an action's dialog can open on today

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #48236

- An action's inline `date` param takes a CEL expression as its `defaultValue`, worked out each time the dialog opens: `{ dialect: 'cel', source: 'today()' }`, or `daysFromNow(7)`. The day is the organization's, in its time zone.
- The dialog of a selection of records does the same with the `default` of a `bulkActionDefs` param. That key already accepted the expression, and the dialog put it into the field as written instead of the day.
- A param backed by a field (`{ field: 'paid_on' }`) takes over the field's default, so a field whose default is `today()` or `NOW()` now opens the dialog on the organization's day, or the current time for a `datetime`.
- A default that cannot be worked out without a record leaves the param empty, and the browser console names the param.
- The refusal of `'today'` or `'NOW()'` on an inline `date` param names the spelling that works.
- `@object-ui/core` exports `dialogParamDefault`.
