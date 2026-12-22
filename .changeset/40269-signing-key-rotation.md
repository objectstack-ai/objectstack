---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

feat(auth): JWT signing keys rotate every 90 days

Clause-②: no
Metadata-protocol: none

The keys that sign this server's JWTs (`sys_jwks`: the `set-auth-jwt` header, OIDC ID tokens, MCP access tokens) now rotate. A key signs for 90 days; the first signature after that mints its successor. The old key stays in `/jwks` for 30 more days, so tokens it signed keep verifying until they expire. Until now a key never expired and was replaced only by hand.

A key minted before this release has no expiry. The first start on this release gives it one, 90 days from that start whatever its age, so upgrading ends no token and replaces no key. The server logs one line when it does this.

With more than one replica, the other replicas publish a new key at their `/jwks` within about a second of its first use. The signing-key cache (`OS_AUTH_SIGNING_KEY_CACHE_TTL_MS`, one hour by default) no longer holds a set of keys past the expiry of its last live key.

A relying party must read keys from `/jwks` and fetch them again when a token names a key it does not have, as standard OIDC libraries do. One that pins a single public key stops accepting new tokens at the first rotation.
