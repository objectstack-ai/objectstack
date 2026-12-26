---
'@objectstack/service-automation': patch
'@objectstack/spec': patch
---

fix(automation): a test read of a sync source without an id field is no longer misled by a field that changes on every request

Clause-②: no
Metadata-protocol: none
Skills-docs: none — no published skill teaches the test read; `content/docs/automation/jobs.mdx` does and is updated here

A test read (`POST /api/v1/automation/_source-trial`, the sync wizard in Studio) tells records apart by the first of `keys`. Where the records had no id field and that one changed on every request, such as a link signed anew, a service that does not page could still answer `proven`, and one that pages well could answer `zero_based`. Links are now compared without what signs them (`sig`, `token`, `expires`, `X-Amz-…` and the like). And where the first key is not named as an id is, a second page whose other fields all read the same, in the same order, answers `repeated`.

A signed link now comes last in `keys`, so the wizard no longer proposes it as the key while there is another: keyed on it, every sync would write every record anew.

The descriptions of `proven`, `repeated` and `not_tried` name these cases, and `not_tried` also names a `watermark` test and any `outcome` but `records`.
