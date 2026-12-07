---
'@objectstack/service-datasource': patch
---

fix(service-datasource): the Setup datasource door decides "same driver" the way the metadata save does

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: an admin who edits a datasource in Setup (the `PATCH /datasources/:name` edit door).

- **Respelled driver.** An edit that only respells the driver (`postgres` to `postgresql`) is the same driver: the pool, the row and the registry entry keep the stored password.
- **Driver change.** Every credential the old driver withheld is dropped from the row, the registry entry and the pool, and each drop is named in `droppedWithheldKeys`, whether or not the edit sends `config`. An edit that keeps the driver keeps every stored credential, as before.
- A driver change that omits `config` on a row holding a legacy inline credential the new driver refuses, which used to answer `400`, now succeeds and names the dropped credential.
