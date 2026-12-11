---
'@objectstack/spec': patch
---

docs(spec): the `resultDialog` `datetime` contract names the deployment's default time zone, not the viewer's, as the display zone of a workspace with no time zone set

Clause-②: no
Metadata-protocol: none

No behaviour change. The `datetime` bullet of `resultDialog` said an answer draws in the workspace's time zone, else the viewer's own. A workspace with no time zone set is answered the deployment's default time zone by `GET /api/v1/auth/me/localization` (set by `OS_LOCALIZATION_TIMEZONE` or a global setting, UTC when the deployment pins none; the zone the server also resolves `today` in), and the console draws in that zone, so the sentence now names that default and says it is never the viewer's own. The datetime section of the field-types guide says the same.
