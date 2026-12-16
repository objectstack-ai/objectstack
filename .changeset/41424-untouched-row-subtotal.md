---
'@object-ui/plugin-form': patch
'@object-ui/fields': patch
---

fix(plugin-form, fields): a starting line nobody edited no longer counts in the master-detail subtotal, the grid footer total or the stored total

Clause-②: no
Metadata-protocol: none

A create form's seeded blank lines (`initialRows`) start on the child's defaults and are skipped by the save until edited. When the amount column carried a non-zero default, those lines were still added to the on-screen subtotal and to the parent `totalField` written in the batch, so the stored total disagreed with the lines actually saved. `sumRows` now skips a line still marked untouched, the same rule the save applies, at every caller (the form's totals stack, its create-time `totalField`, and the line-items panel's rollup).

The grid's footer total (`sumColumn`, drawn under the declared total column) skips the same untouched lines, so on a form with no totals stack the footer matches what the save writes.
