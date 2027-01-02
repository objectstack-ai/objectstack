---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a create on an external MySQL table answers the stored row when its own number id is spelled otherwise than the column prints it

Clause-②: no
Metadata-protocol: none

A create with the id `12` on a MySQL table whose key is a `decimal(10,2)` stored the row and then failed as a server fault, because MySQL prints that key as `12.00` and the two texts were compared. A person who tried again met a duplicate key. The same happened to `7.0` or `+7` in a `decimal(20,0)`, to `0012` in a `bigint`, and to a `zerofill` key, one record at a time or several. The create now answers the stored record, with its id as the database prints it, as PostgreSQL already did.
