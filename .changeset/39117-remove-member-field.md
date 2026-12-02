---
'@object-ui/auth': patch
---

fix(auth): `removeMember` sends `memberIdOrEmail`, the key the remove-member endpoint reads, so the console's Remove member works again

Clause-②: no
Metadata-protocol: none

The console's Members page sent `POST /organization/remove-member` with `{ organizationId, memberIdOrUserId }`. better-auth's remove-member endpoint reads `memberIdOrEmail`, so every removal was refused with `400 VALIDATION_ERROR` naming `body.memberIdOrEmail`, and the member stayed in the organization. The auth client now sends `memberIdOrEmail`, the same key `@objectstack/client`'s `organizations.removeMember` sends, and that call is now typed against better-auth's own organization client, so another spelling no longer compiles there.

The parameter of `removeMember` is renamed on `AuthClient` and on the `useAuth()` / `AuthContext` value: `removeMember({ organizationId, memberIdOrUserId })` becomes `removeMember({ organizationId, memberIdOrEmail })`. The value is unchanged: a member id (or the member's email). Code that called it with the old key never removed anyone; rename the key.
