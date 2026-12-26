---
"@objectstack/driver-turso": minor
---

Clause-②: no
Metadata-protocol: none

feat(driver-turso): `storageChecksDelayMs` runs the storage checks after a remote schema sync has answered

After a remote schema sync the driver reads each table whole, up to three times, to learn which date, time, json and boolean columns can be filtered by their index. A host that starts a server while its first visitor waits can now set `storageChecksDelayMs`, and the checks run that long after the sync. Queries answer the same before and after them. Without the option nothing changes.
