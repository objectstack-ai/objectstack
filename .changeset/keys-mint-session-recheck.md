---
'@objectstack/runtime': patch
---

fix(runtime)!: `POST /keys` hands out a new key only while the signed-in session that admitted the caller still admits it

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, stored row shape or metadata type changes; what narrows is which mint requests the door answers with a key, and a refused mint has no rewritten form -->

**BREAKING** accept-set narrowing of `POST /api/v1/keys`. Once the door has written the `sys_api_key` row, it reads the caller's session again, from the auth service's own session read (not from what the request read when it arrived), before it answers.

What each answer becomes:

- The session no longer exists, has expired, or now resolves to another user: `201` with the key → `401 UNAUTHENTICATED` with the door's signed-in-session message, and the row just written is stored `revoked: true`, so it never authenticates.
- The session read throws: `201` with the key → `503`, the store-unavailable answer the door already gives when the tenancy or key-policy read fails; the row is revoked the same way.
- The revocation itself cannot be written: `500` (`Failed to create API key`), as for a failed insert.
- None of these answers carries the key.

Kept as before: a caller whose session is still live gets its key exactly as before, at the cost of one more session read per mint; every check ahead of the insert is unchanged; a composition with no `auth` service mints as before.

The fix for a caller who receives the `401`: sign in again and create the key.
