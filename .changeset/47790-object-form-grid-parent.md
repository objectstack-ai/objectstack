---
'@object-ui/components': patch
---

fix(form): a column condition of a grid field in an `object-form` reads the form as `parent`

Clause-②: no
Metadata-protocol: none

A column of a `grid` field in an `object-form` can carry `visibleWhen`, `readonlyWhen` or `requiredWhen` that reads the form around it, such as `parent.status == 'paid'`. The form handed its grid nothing to read, so none of the three took effect: the column always showed, no cell locked and no cell was marked. The grid now gets the values of its form, edits that are not saved yet included, and follows them while the person types, as `record:line_items` and `object-master-detail-form` already did.

`readonlyWhen` follows the rule of those two blocks: it locks a line that has an `id`. A line added in a grid field gets no `id`, so its cells stay editable.

A condition that was written and did nothing now works, so a column may disappear or an empty cell may turn red on a form where it did not before.
