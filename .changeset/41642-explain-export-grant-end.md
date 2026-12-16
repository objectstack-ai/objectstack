---
'@objectstack/spec': minor
'@objectstack/plugin-security': patch
'@objectstack/client': patch
'@object-ui/app-shell': patch
---

feat(setup): "Check if someone can access" offers Export, and a personal exception shows when it ends

Clause-②: yes
Metadata-protocol: added

Setup's "Check if someone can access" dialog now offers a fifth operation, Export (导出), after Delete. A personal exception in the answer now says when it ends: 「个人例外（至 2027-01-15）」, or 「个人例外（长期）」 when the grant has no end date. The day is the grant's last day in the organization's calendar, as the permission set's personal-exceptions list shows it.

The explain response (`POST /api/v1/security/explain`) gains one optional, read-only output field, `layers[].contributors[].source.until`, on a `direct` source only. It is the end (`valid_until`, the exclusive bound, as an ISO-8601 instant) of the user's own window-active grant rows that confer the set in the organization explained, counted as the resolver counts them. When several rows confer the set, it is the latest end, and it is `null` when any of those rows is open-ended. It is left out when the engine did not read the user's grant rows (a principal explaining itself), could not read a bound from them, or holds the set through no row of that organization (the Default Organization's platform-standing anchor). No authorization path, no `allowed` verdict and no existing field changes.

`client.security.explain` now types `operation` as the spec's `ExplainOperation`, so `export` type-checks. The server already accepted it.
