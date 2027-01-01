---
'@objectstack/spec': patch
'@objectstack/metadata-core': patch
'@objectstack/objectql': patch
---

fix(spec): an order form on a page keeps its total after the upgrade to 19.1 where another package of the app defines the lines

Clause-②: yes (widening)
Metadata-protocol: none

19.1 sums nothing for an `object-master-detail-form` entry that names `totalField` and no `amountField`, unless the parent's field group that places the lines names the column (`amountField`). The platform writes the missing `amountField` when an app built for 19.0 or earlier loads. In an app of several packages it did not where another package of the app defines the child object: unless that group names the column, the form showed no total, and the new record was saved with that field empty.

The conversion now reads the objects and extensions of every package of the app, by the rules it has for one package, and writes the column in the page's own package. An installed app gets its totals back at its next start. Its stored copy is not changed, and no package is rewritten outside its own protocol range.

Where the app does not prove which column was summed, for example because no package of it defines the child object, the page stays as written, and its form saves no total unless the parent's field group that places the lines names the column. The start log now names each such page once, with its package and the total field, and says what to do: if that group names an `amountField`, change nothing; if it names none, set `amountField` on the page's entry to the numeric child column, or delete `totalField`. This holds for an app of one package too.

**Records already saved without a total are not repaired.** To find them, list the records of the parent object created since the upgrade to 19.1.0 whose total field is empty while they have lines. Enter the total by hand or compute it from the lines. Where the page and the lines are in one package and the parent's field group in another package names a different column, 19.1.0 summed the lines' own column instead of the group's, so those records hold a wrong total and not an empty one; the page now sums the group's column.

For code that reads the result: `applyArtifactForwardConversions` in `@objectstack/metadata-core` returns one more field, `unprovenTotals`, a list of the new type `ArtifactUnprovenTotal` (`conversionId`, `path`, `reason`) with the entries described above.
