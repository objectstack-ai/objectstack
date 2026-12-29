---
'@objectstack/driver-sql': patch
---

fix(driver-sql): on MySQL, a record shared twice with the same person is counted once

A record can reach one person through two shares: one made by hand and one by a rule, or two of the person's business units. MySQL could then count that record several times, so a report grouped by a field of a related record showed a number that was too high. Lists were right, and nobody saw a record that was not shared with them. PostgreSQL and SQLite were not affected.

Lists and opening one record run as before. For a person with tens of thousands of shares, some counts take longer on MySQL, most of all a count that is narrowed to a few records.

Clause-②: no
