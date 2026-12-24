---
"@object-ui/app-shell": patch
---

fix(app-shell): Setup → Connector connections says "Connected" only once the service accepted the connection. After the sign-in, the row says "Checking connection…" until the server has the service's answer; when the service refuses a few seconds later, the row changes to "Reconnect required" by itself and no success notice stays beside it.

Clause-②: no
Metadata-protocol: none
