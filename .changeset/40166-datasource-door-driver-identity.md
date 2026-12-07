---
'@objectstack/service-datasource': patch
---

fix(service-datasource): the Setup datasource door decides "same driver" the way the metadata save does

Clause-②: no
Metadata-protocol: none

Who sees it: an admin who edits a datasource in Setup (the `PATCH /datasources/:name` edit door) whose stored row still holds a credential the read withholds.

- **Respelled driver.** Before: an edit that only respelled the driver (`postgres` to `postgresql`) kept the stored password in the row, because the save reads both spellings as one driver, but the door rebuilt the live pool without it, so the datasource failed to connect until the next restart. Now: the door resolves the driver the same way (`resolveDriverId`, a plugin driver id compared as written), and the pool, the row and the registry entry all keep the password.
- **Driver change without `config`.** Before: the stored config rode the edit into the new driver's pool, and a key only the old driver withholds (for example mongo's `options.proxyPassword`, turso's `authToken`) reached the save as if the author had written it, so it was kept and not named. Now: the edit behaves exactly like one that sends the config back as the read served it. Every credential the old driver withheld is dropped from the row, the registry entry and the pool, and `droppedWithheldKeys` names each drop. An edit that keeps the driver keeps every stored credential, as before.
