---
'@object-ui/plugin-detail': minor
---

fix(plugin-detail)!: a record page's body table totals a currency column only when the parent rolls it up with sum

Clause-②: no (narrowing)
Metadata-protocol: semantic

<!-- adr-0087: not-required (no-migration-prescription) the change is to which columns a renderer draws a total under; no authorable key, accepted value or stored row changes shape, so the ledger has nothing to convert and objectstack migrate meta nothing to rewrite -->

**BREAKING** visible default. The totals row under a related list drawn as a record's body table used to add up every `currency` column, whatever it held, so a rate column was summed: a quote's two lines at 50,000 and 75,000 a unit showed a total of 125,000 under the unit price. A `currency` column now follows the rule a `number` / `integer` / `decimal` column already followed: it is totalled only when the record's own object declares a `summary` field with `summaryOperations.function: 'sum'` over that column of the child. A body table whose parent rolls none of its columns up draws no totals row.

- **Unchanged for a column that totals:** the figure is still the server's (the parent's stored roll-up when it sums the same rows, otherwise an aggregate over the list's condition), and its currency handling is the same: a `fixed` code, the tenant default for `dynamic`, the parent's code for a `record` amount that follows its parent, and no total across currencies for a `record` amount whose rows carry their own code.
- **Unchanged elsewhere:** the editable line-item grid's Subtotal, Tax and Total stack, and list views' column summaries.

Upgrade note: an app that relied on a body table totalling a money column it never rolled up loses that total on upgrade. To keep it, declare the roll-up on the parent: a `summary` field whose `summaryOperations` names the child object, the child's stored `currency` column and `function: 'sum'`. A formula column cannot be rolled up; store the amount as a `currency` field carrying the same `expression`. Until HotCRM declares those roll-ups on its quote and opportunity lines, their body tables show no total, which is the intended reading: their unit price is a rate and their line total is an on-read formula.
