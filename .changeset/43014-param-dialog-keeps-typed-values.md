---
'@object-ui/app-shell': patch
---

fix(app-shell): an open action dialog keeps what the user typed when their permissions are read again

Clause-②: no
Metadata-protocol: none

A new read of the user's positions, permissions or features while an action's parameter dialog was open set every value back to its default, even when the same parameters stayed visible. The typed values now stay. A parameter that such a read reveals starts from its default, and one that it hides is not submitted. A new opening still starts from the defaults.
