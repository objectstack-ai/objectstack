---
"@objectstack/spec": patch
"@objectstack/metadata-core": patch
"@objectstack/objectql": patch
---

fix(spec): an order form on a page keeps its total after the upgrade to 19.1 where another package of the app defines the lines

Clause-②: no
Metadata-protocol: none

An `object-master-detail-form` entry that names `totalField` and no `amountField`, in an app of several packages built for 19.0 or earlier, got no `amountField` from the conversion when its child object is defined by another package of the same app. The form showed no total, and the new record was saved with that field empty.

The conversion `master-detail-amount-field-defaulted` now reads the objects and extensions of every package of the app, by the rules it has for one package, and writes the column in the page's own package. An installed app gets its totals back at its next start. Its stored copy is not changed, and no package is rewritten outside its own protocol range.

**Records already saved without a total are not repaired.** To find them, list the records of the parent object created since the upgrade to 19.1.0 whose `totalField` is empty while they have lines, and enter the total or save it again from the lines. A record the form saved with no lines is not one of them.
