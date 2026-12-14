---
'@objectstack/plugin-auth': patch
---

fix(auth): a ban set through the administrator's user update is in force for exactly the expiry it names

Clause-②: no
Metadata-protocol: none

A ban an administrator sets through the general user update is in force for exactly the expiry that update names, and a ban that names no expiry is in force on every door until an administrator lifts it — the same rule the dedicated ban action holds. An update that names no ban field leaves a running ban as it was.
