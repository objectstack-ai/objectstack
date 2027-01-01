---
"@objectstack/service-analytics": patch
---

fix(analytics): a row with no related record is in the empty group for a reader no read rule restricts

Clause-②: no
Metadata-protocol: none

A chart grouped by a field of a related record no longer says `(restricted)` for rows that have no related record when no read rule on the related object restricts the reader. Served by `engine.aggregate`, such a query now answers the empty value for that group, sorted last, as the native SQL path does. A reader whom a read rule restricts still gets `(restricted)` for unreadable and absent records alike. The empty group is also kept apart from related records whose field holds the text `null`.
