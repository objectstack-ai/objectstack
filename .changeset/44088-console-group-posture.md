---
'@object-ui/app-shell': patch
'@object-ui/auth': patch
---

refactor(console): the record form, the object data page and the position delete no longer read the retired tenancy posture `group`

Clause-②: no
Metadata-protocol: none

A server refuses to start with the posture, so no page showed these any more: the "Creates in …" badge on a new record, the organization column on an object's data page, and the reading of several organizations when a position is deleted. Under `single` and `isolated` every page is as before.
