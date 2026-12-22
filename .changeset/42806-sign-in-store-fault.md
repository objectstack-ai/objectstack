---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): a password sign-in the database does not answer is a server error, not a wrong password

Clause-②: no
Metadata-protocol: none

When a database read failed or timed out during a password sign-in, three of the reads behind it answered `401 INVALID_EMAIL_OR_PASSWORD`, so a user with the right password was told it was wrong. They now answer `503 SERVICE_UNAVAILABLE`, with a sentence that asks to try again. Nothing is accepted unchecked: such a sign-in still leaves no session. It no longer counts toward the account's sign-in lock. A wrong password still answers `401` and still counts.

The same read guards the other password checks, such as the current password of a password change, and those answer the `503` too.
