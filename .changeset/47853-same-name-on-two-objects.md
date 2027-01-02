---
'@objectstack/metadata': patch
---

fix(metadata): two objects may each have an action, or a field, of one name when metadata is read from files

Clause-②: no
Metadata-protocol: none

With `filesystemLoader: true` (off by default), an action `approve` on `lead` and another `approve` on `case` are two legal files, but `MetadataManager.loadMany('action')` answered only one of them, and so did `loadManyKeyed`. Two fields of one name on two objects lost one in `list('field')` as well. All three reads now answer both. An item of the same name on the same object that two loaders hold is still answered once, from the first loader.
