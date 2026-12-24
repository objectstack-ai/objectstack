---
"@objectstack/driver-turso": patch
---

On a remote Turso datasource, an object saved again without its `external` block no longer reads and writes the old external table when creating its own table fails. The three remote schema doors now bind the object to its own table before their DDL, as the local face already did, so a failed sync leaves reads and writes on the object's own name (where the database refuses a write that has no table) instead of putting new records in the external table with no error.
