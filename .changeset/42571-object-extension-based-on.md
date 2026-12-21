---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
---

feat(spec): an object extension records the app version its default visibility was set under (`basedOn`)

Clause-②: yes (widening)
Metadata-protocol: added

`ObjectExtensionSchema` takes an optional `basedOn`: the app's version when the extended object's default visibility (`sharingModel`) was last written or kept, as a position or permission-set adjustment already records it. It is advice for the upgrade notice only and gates nothing (ADR-0168 D3, ADR-0146 D2); the registry fold never applies it to the object.

The Setup default-visibility door (`PUT /security/object-default-visibility/:object`) now stamps the app package's manifest version as `basedOn` on every write of the key, in the pending draft and in the published row, and takes it off together with the key when the value returns to the app's. `basedOn` is not content: a row left with only its target and `basedOn` is deleted, as an emptied row was before. The same value written again under a newer app version is written (and leaves a history row) so the row records the version it was confirmed under; under the same version nothing is written.

Nothing stored is refused or reshaped: rows written before this change simply carry no `basedOn`. A runtime older than this minor still refuses the key, so a pair row or a pair export carrying `basedOn` does not install there.
