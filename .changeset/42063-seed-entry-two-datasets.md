---
'@objectstack/spec': patch
---

docs(spec): the upgrade entry `seed-key-repeated-record-refused` now covers two datasets and two packages

Clause-②: no
Metadata-protocol: none

The upgrade entry for the rule `seed-record-key-repeated` described only two records of one seed dataset. It now also covers the other cases the load refuses, and no behaviour changes:

- two `upsert` or `update` datasets of one object in one package, whose records have the same key and set the same column to different values;
- the same between two packages: both are named, and the package earlier in the environment's load order keeps its value, so a value may change once. A `secret` or `password` column that both packages set is refused whatever the values are;
- what stays legal (columns the records do not share, equal stored values, an `ignore` side, `env` or `locale` lists that never meet), which columns are not compared, which loads refuse a clash, and how to fix each case.
