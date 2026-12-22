---
'@objectstack/spec': patch
---

docs(spec): the `ISharingService.grant` contract states that a non-system caller's share is always a manual share

Clause-②: no
Metadata-protocol: none

The doc comment on `ISharingService.grant` now names the refusal the service already makes: for a non-system caller, a `source` other than `'manual'`, or any `sourceId`, is refused with `VALIDATION_FAILED`. `GrantShareInput` keeps both fields, because the platform's own paths write them under a system context. No type or behaviour changes.
