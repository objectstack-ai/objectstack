---
"@objectstack/plugin-approvals": patch
---

fix(plugin-approvals): a save of many lines asks once whether their master is held by an approval

Clause-②: no
Metadata-protocol: none

The approvals plugin refuses to insert, change or delete the lines of a record that an approval holds. It asked about the record once for every line, twice where the record declares `closedStates`, also when no approval was ever opened. The answer "nothing holds it" now serves the other lines of the same call or the same transaction for up to 250 ms. On PostgreSQL 10,000 lines under one record go from about 6.4 to 0.7 s for an insert, 6.0 to 0.2 s for an update and 5.9 to 0.1 s for a delete, in this check.

What is refused stays refused. An approval that is opened or decided inside the same transaction is met by the next line. One that another person opens while the save runs is met by the first line written 250 ms later at most.
