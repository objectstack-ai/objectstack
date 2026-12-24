---
'@objectstack/metadata-protocol': patch
---

fix(seed): a load of sample data that loses an answer from the database ends with right totals

Clause-②: no
Metadata-protocol: none

When the connection to the database dropped just after a batch of sample rows was stored, the loader tried again, found the rows and went on. It reported success, but the roll-up fields of the parent records were never computed: an order could show a total of 0 while its lines were there, until the sample data was loaded again.

The load now checks those totals itself before it ends, up through every level: the lines' order, and the order's account. The rows are still counted as inserted. A load in which nothing goes wrong reads and writes no more than before.

Rows of an object that refers to itself, such as a tree of categories, are written one at a time. There a lost answer stored the row twice when the object had no unique field. The loader now looks for the row by its key before it tries again, as it already did for a batch.

Rows that are stored but reported as an error, because an `afterInsert` hook failed, are now counted in their parents' totals as well. The load still reports the errors.
