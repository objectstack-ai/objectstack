---
'@object-ui/plugin-timesheet': patch
---

Clause-②: no
Metadata-protocol: none

Clearing a timesheet cell no longer deletes an entry that somebody else has changed since the person saw it. The entry is kept, the cell shows its value of now and says "Not saved: This record was modified by someone else". Clearing an entry nobody else touched deletes it as before, also right after its number was typed. A typed number is saved as before.
