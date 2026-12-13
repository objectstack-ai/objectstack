---
'@objectstack/service-storage': patch
'@objectstack/plugin-approvals': patch
'@objectstack/spec': patch
---

fix(storage,approvals): a file keeps the holder that took it first; approval action rows act in the request's organization

Clause-②: no
Metadata-protocol: none

At the doors that hand a file to a record field — a record write's file fields, `IFieldFileService.claimFiles`, and the seed loader that claims through it — a file an attachment holds keeps that holder. A record write that names, in a file field, a file an attachment holds now gives that field its own copy, as it already does for a file another field owns; the attached file stays the attachment's. `IFieldFileService.claimFiles` refuses such a file with `409 RESOURCE_CONFLICT`, the answer it already gives for a file another field owns, and its published refusal list in `@objectstack/spec` now names both.

An approval decision or comment that carries attachments is written in its request's organization, so a file copy made for it is stamped with that organization, as the action row is.
