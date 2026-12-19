---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): a user an administrator creates with a phone number can sign in with it

Clause-②: no
Metadata-protocol: none

Creating a user with a phone number (Setup → Users → Create User, or `POST /api/v1/auth/admin/create-user`) answered success and showed the number, but stored nothing. The phone-only users created this way could not sign in at all. The number is now stored on the user, so phone and password sign-in works for the new user, including a user with no email address.

The answer now reports the number the user record holds, read back after it is stored, instead of the one in the request. Two cases are now refused before any user is created: a phone number another user already signs in with (409 `USER_ALREADY_EXISTS`), and a server that has no data engine to store the number in (501 `NOT_IMPLEMENTED`). The number is not marked verified. Users created before this fix still have no stored number. For a user with an email address, add it with the identity import's upsert, matched by email. Create a phone-only user again.
