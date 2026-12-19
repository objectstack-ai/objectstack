---
'@objectstack/driver-memory': patch
'@objectstack/driver-turso': patch
---

fix(driver-memory, driver-turso): a read through a `controlled_by_parent` master in the legacy `namespace__name` form returns its rows on the in-memory driver and on Turso's remote face

Clause-②: no
Metadata-protocol: none

A composed `ReadableIds` leaf names its parent object. An object in the legacy `namespace__name` form is stored without the namespace (`crm__account` is stored in `account`), and the engine hands the driver that storage name for every other read of it. The in-memory driver read the parent's rows by the object's name, found none, and a member listing the details of such a master got an empty page with no error. Turso's remote face named the object as the table, so the whole statement failed with `no such table`.

Both now address the parent by its storage name, as the SQL driver already does: the in-memory driver reads its rows and judges its scope against its declared fields there, and the remote face builds the subquery on its table, walls it with the read's tenant, and compiles its scope against its declared columns. Objects whose name is their storage name answer exactly as before.
