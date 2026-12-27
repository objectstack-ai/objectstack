---
"@object-ui/app-shell": patch
---

fix(app-shell): Setup → Connector connections shows the check that follows a sign-in. The row says "Checking connection…" until the server's check has ended, for at most 90 seconds. When the service refuses the connection a few seconds after the sign-in, the row changes to "Reconnect required" by itself. The success notice comes only when the connector is live.

Clause-②: no
Metadata-protocol: none
