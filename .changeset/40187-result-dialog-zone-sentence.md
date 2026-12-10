---
'@objectstack/spec': patch
---

docs(spec): the `resultDialog` `datetime` contract names UTC as the display zone of a workspace with no time zone set

Clause-②: no
Metadata-protocol: none

No behaviour change. The `datetime` bullet of `resultDialog` said an answer draws in the workspace's time zone, else the viewer's own. A workspace with no time zone set is answered `UTC` by `GET /api/v1/auth/me/localization` (the deployment default the server also resolves `today` in), and the console draws in that zone, so the sentence now says UTC. The datetime section of the field-types guide says the same.
