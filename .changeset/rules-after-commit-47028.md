---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a sharing rule stored while a transaction is open counts for the records that transaction commits

Clause-②: no
Metadata-protocol: none

Where unit rows are stored, the one read of an object's rules after a transaction that wrote its records answers for the rules that share with people as for those that share with a business unit, and the records are judged again when those rules changed meanwhile. A rule that came to share with a business unit gives the row that names the unit, and no row that names a person. A write whose rules did not change sends no further statement.
