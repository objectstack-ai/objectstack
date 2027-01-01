---
'@objectstack/plugin-auth': patch
---

Clause-②: no
Metadata-protocol: none

Creating the same user twice at the same moment on PostgreSQL answers the later request `400 USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL`, as it does when sent a moment later. It answered 500 wherever the account is stored in one unit with something else: a membership in the current organization, a permission set, a position or a phone number. One account was stored then too.
