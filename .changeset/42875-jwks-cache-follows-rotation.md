---
'@objectstack/plugin-auth': patch
---

fix(auth): no HTTP cache serves `/jwks` from before a signing-key rotation

Clause-②: no
Metadata-protocol: none

`GET /api/v1/auth/jwks` answered `Cache-Control: public, max-age=300, stale-while-revalidate=86400`. A new signing key signs from the moment it is minted, so after each 90-day rotation an application that reads `/jwks` through a cache honouring that header could refuse new tokens, for five minutes or more, until the cache refreshed.

The header now follows the keys: `public, max-age=N, must-revalidate`. `N` is 300, less when the current key stops signing sooner, and 0 while a rotation is under way. `stale-while-revalidate` is gone from this answer; the discovery documents under `/.well-known/`, which carry no keys, keep it.
