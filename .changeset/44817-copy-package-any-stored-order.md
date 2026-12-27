---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): copying a package no longer leaves out an item that was stored before the one it names

Clause-②: no
Metadata-protocol: none

`duplicatePackage` (`POST /api/v1/packages/:id/duplicate`) writes the copy one item at a time, in stored order, and the save refuses an item naming one the copy does not hold yet. A list view stored before the object it shows was therefore missing from the copy and reported in `failed[]` (`list-view-object-outside-closure`). The same happened to a dataset, an action, a flow, a seed or a permission set stored before its object, and to a report or a dashboard stored before its dataset.

The copy now tries such an item again once more of the package is in, so the stored order no longer matters. An item the save refuses for another reason is still in `failed[]`, once, with the reason of its last try.
