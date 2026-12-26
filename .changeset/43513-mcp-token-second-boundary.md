---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): an MCP access token issued right after a password change is no longer refused when issuing it crossed into the next second

Clause-②: no
Metadata-protocol: none

The MCP door refuses an access token issued before its subject's password last changed. The token carries its issue time twice: `iat`, in whole seconds, and `iat_ms`, in milliseconds, read a moment later. When the clock passed into a new second between the two, the door ignored `iat_ms` and read the token as issued at the start of the `iat` second. If the password had changed in that second, a new token was refused with `401` until the app refreshed again.

- An `iat_ms` later than the second its `iat` names is now read as the last millisecond of that second. A token issued after the change is admitted, also when issuing it took longer than a second.
- A token issued before a password change is still refused. So is a token issued in the second of the change with no `iat_ms`, with one that is not a whole number of milliseconds, or with one earlier than its `iat` second.
- An app admitted without a consent step keeps the whole-second rule, as before.
