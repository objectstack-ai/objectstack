---
'@objectstack/service-settings': patch
---

fix(service-settings): a settings batch is announced once every row of it is written

Clause-②: no
Metadata-protocol: none

`SettingsService.setMany` used to fire `settings:changed`, and publish the change to peer replicas, after each row of a batch, while the rest of the batch was still being written. A subscriber that re-reads the namespace on each event (the auth plugin rebuilds its sign-up audience this way) could read a state nobody wrote: a batch of `audience_posture: 'open'` and a new permission set ran `open` with the old set until a later pass landed.

The batch's events now go out after its last row is written: still one event per key, in the order of the patch, with the same event shape, so no subscriber changes. When a row fails part-way, the rows written before it are still announced before the error is thrown, so no subscriber keeps reading a value the store no longer holds. Nothing an author can write changes.
