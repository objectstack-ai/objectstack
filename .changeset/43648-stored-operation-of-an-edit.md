---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): an edit of a published item is recorded as an update, not a creation

Clause-②: yes (widening)
Metadata-protocol: none

Publishing an item removes its draft, and the next edit was then stored in the item's history as `create`. It is now stored as `update`, because the item exists. The first edit of an item an app ships in code is stored as `update` too, also when it is saved into the app's customization package. `create` is kept for an item that did not exist: a new item, one made again after it was deleted, and a new language of an email template. Entries already stored keep the operation they were recorded with. Nothing to migrate.

The registry a host passes on `SysMetadataEngine` may now also offer `getArtifactItem`, which is optional. A host without it needs no change: its first edit of a shipped email template that states no override is stored as `create`, as before.
