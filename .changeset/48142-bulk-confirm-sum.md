---
'@objectstack/spec': minor
'@object-ui/core': minor
'@object-ui/plugin-grid': minor
'@object-ui/plugin-list': patch
---

feat(ui): a bulk action's confirmation can say the total of the ticked records

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up owed (skills/objectstack-ui, the bulk confirm `sum` hole)

- A bulk action's `confirmText` takes `{{ sum.<field> }}`, the total of a numeric field of the view's object over the records the run covers: `Mark {{ count }} invoice(s) as paid, {{ sum.total }} in total?`. The field need not be a column of the view.
- The total is written as the list writes the field. Amounts in different currencies, or quantities in different units, are never added: each currency or unit gets its own total (`$100.00 + €50.00`).
- A field that cannot be totalled (misspelled, not numeric, or not readable by the user) prints `—`, and the browser console names the field and the reason.
- A param named `sum` keeps the name, so a sentence that already reads `{{ sum }}` is unchanged.
- `@objectstack/spec` exports `BULK_CONFIRM_SUM_ROOT`, and `bulkConfirmTemplateRoots` answers `sum` last. `@object-ui/core` exports `bulkConfirmSumFields` and `replaceBulkConfirmSums`.
