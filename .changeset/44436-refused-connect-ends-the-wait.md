---
'@object-ui/app-shell': patch
---

fix(app-shell): a connector connection the vendor refuses at once no longer keeps the page waiting

Clause-②: no
Metadata-protocol: none

Under Setup, on the connector connections page, an administrator could sign in at the vendor and have the vendor refuse the new connection right after. The page then kept saying "Finish signing in in the window that opened" and kept every other connector's button disabled, until the sign-in window was closed or ten minutes passed.

The wait now ends when that connection is refused: the sign-in window closes, the row shows "Reconnect required" with what to do, and the other connectors can be connected at once. A reconnect that starts from "Reconnect required" still waits for its own result.
