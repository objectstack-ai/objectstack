---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
---

fix(seed): loading sample data again repairs totals that a cut-off load left wrong

Clause-②: no
Metadata-protocol: none

A load of sample data that lost its connection could leave a parent record with a wrong total: the order lines were stored, and the order's total over them was not. Loading the same data again found every line already there, wrote nothing, and left the total wrong until somebody edited a line. The error message told you to load the data again, and that did not help.

Now the second load repairs it. At the end of a load, the roll-up summary fields of the parents that the already stored rows point to are compared with what their child records add up to, and only a parent whose value is wrong is written. This covers every roll-up function, a filter on the roll-up, and totals of totals (order lines to order to account). Records a user added to a sample parent count in its total. A parent that no row of the load points to is not touched.

Loading a complete set again still writes nothing: no hook runs and `updated_at` does not move. A total that differs only by what an older database column rounds away counts as right. The check adds one read for each roll-up field over an object of the load. It runs wherever sample or seed data is loaded: at each start of the server for the app's own seeds, when seeds are published, and when a new organization is filled.

If a total cannot be checked or written, the load still succeeds. The total is counted in `summariesStale` and named in the server log, as before. That log line also said that saving the parent record recomputes its totals. It does not, so the line now says to save one of its child records.
