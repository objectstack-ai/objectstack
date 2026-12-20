---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth)!: a user an administrator creates or imports with a phone number can sign in with it

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is the answer of the create-user and import-users admin doors to a phone number another user already signs in with, and of create-user to a phone number on a server with no data engine, requests with no rewritten form -->

**BREAKING** accept-set narrowing of the two admin doors that create users, `POST /api/v1/auth/admin/create-user` (Setup → Users → Create User) and `POST /api/v1/auth/admin/import-users` in `insert` mode. Callers newly get:

- **create-user, a phone number another user already signs in with:** `409 USER_ALREADY_EXISTS`, and no user is created. Before, the request answered `200` and created a user with no phone number.
- **create-user, a phone number on a server with no data engine:** `501 NOT_IMPLEMENTED`, and no user is created. Before, it answered `200` and stored no number. Create the user with an email address instead.
- **import-users `insert`, a row whose phone number another user already signs in with:** that row fails with `USER_ALREADY_EXISTS` on `phone_number` and no user is created for it; the other rows import as before. A dry run reports the same row error, whether the rows match by email or by phone. Before, the row was created with no phone number.

The fix: creating a user with a phone number, either way, answered success and showed the number, but stored nothing, so phone-only users created this way could not sign in at all. The number is now stored on the user, so phone and password sign-in works for the new user, including a user with no email address. The number is not marked verified. `upsert` imports are unchanged: they already stored the number on the user they match.

create-user's answer now reports the number the user record holds, read back after it is stored, instead of the one in the request. Where the number cannot be stored, the request (or the import row) is refused with `500 INTERNAL_ERROR`; where the server runs the creation as one unit of work, no user is left behind, and otherwise the message says the user was created without the number.

Users created before this fix still have no stored number. For a user with an email address, add it with the identity import's `upsert`, matched by email. Create or import a phone-only user again.
