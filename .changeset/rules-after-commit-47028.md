---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a sharing rule stored while a transaction is open counts for the records that transaction commits

Clause-②: no
Metadata-protocol: none

The rules of an object are read once after each transaction that wrote its records, for rules that share with people as for rules that share with a business unit, and the records are judged again when those rules changed meanwhile. A write whose rules did not change sends no further statement.
