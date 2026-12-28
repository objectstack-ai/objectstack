---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): reverting a publish that dropped a field and its list column restores both in one call

Clause-②: no
Metadata-protocol: none

`POST /packages/:id/commits/:commitId/revert` takes the items of a commit back one by one. A view that names a dropped field again was judged before the object with that field was back, so the answer was `success: false` with `list-view-field-unknown`: the object restored, the view not. Sending the same revert again completed it.

A restore that is refused by a check of the restored body, before anything is written, is now asked again once the revert has put back another item of the commit. The rules are the same: a view that names a field the revert does not bring back is still refused, and reported in `failed[]`.
