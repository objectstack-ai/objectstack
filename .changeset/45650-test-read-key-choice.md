---
'@objectstack/service-automation': patch
'@objectstack/spec': patch
---

fix(automation): a test read of a sync source without an id field is no longer misled by a field that changes on every request

Clause-②: no
Metadata-protocol: none
Skills-docs: none — no published skill teaches the test read

A test read (`POST /api/v1/automation/_source-trial`, the sync wizard in Studio) tells records apart by the first of `keys`. Where the records had no id field and a link signed anew on every request came first, a service that does not page could still answer `proven`, and one that pages well could answer `zero_based`. A link with a query now comes last in `keys`, so it is also no longer the first key the wizard proposes while there is another. And a second page on which another text field that differs in every record reads the same, in the same order, now answers `repeated`.

The description of `not_tried` now names every case in which it is answered: any `outcome` but `records`, `paging` with style `none`, and a `watermark` test.
