---
'@objectstack/plugin-audit': patch
---

fix(plugin-audit): the audit sealer no longer reads the newest sealed hour again when it has nothing to seal

Clause-②: no
Metadata-protocol: none

The audit sealer looks for new rows every few minutes. Each time it read every row of the newest sealed hour again, although that hour was sealed. After a busy hour this took seconds, in the server's own process, and whoever was saving at that moment waited.

Now it first asks the database for one row that is still to seal. When there is none, it stops there. It also no longer loads the row lists of a week's checkpoints to compare the counts. With 50,000 rows in the newest hour, such a pass took 110 ms instead of 1,433 ms on PostgreSQL, and 39 ms instead of 601 ms on SQLite.

What is sealed does not change. Late rows are found as before, and a pass that has something to seal reads the same hours as before.

Two cases still read the hour every time: a table whose text comparison ignores case, such as a MySQL table created by an older release, and an hour in which more than 2,000 organizations wrote rows.
