---
'@objectstack/core': patch
'@objectstack/runtime': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-sharing': patch
'@objectstack/service-messaging': patch
'@objectstack/cloud-connection': patch
---

fix: a door that hands out a lasting credential asks the store whether the session still holds

Clause-②: no
Metadata-protocol: none

A door that hands out a lasting credential asks the store whether the session still holds. A session that does not hold gets `401`, and one that cannot be read gets `503`; nothing is handed out and nothing new works. A caller with an API key is served as before.
