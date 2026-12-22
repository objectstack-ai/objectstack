---
'@objectstack/driver-sql': patch
---

fix(driver-sql): two objects bound to one external table are each filtered by their own fields

Clause-②: no
Metadata-protocol: none

When two objects were imported from the same remote table (all customers, and key accounts), every filter on the object bound first was compiled with the declarations of the one bound last. If the two map a column to different field names, a filter by the first object's own field was refused as an unknown column. If the names agree, its declared field types were not applied to the comparison. On Oracle, a record with a `RAW(16)` key was not found by its id, so opening it answered "not found"; on SQL Server, a `uniqueidentifier` was not matched by a text search, and a filter on a legacy `datetime` column could miss the value just read, with no error.

Each object is now read by its own fields, column map and types, whichever was bound last. An external table bound by one object is read as before.
