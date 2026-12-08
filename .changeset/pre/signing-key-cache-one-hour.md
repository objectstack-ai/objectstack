---
'@objectstack/plugin-auth': patch
---

Clause-②: no
Metadata-protocol: none

The JWT signing keyring (`sys_jwks`) is now held for up to one hour by default instead of 30 seconds, configurable with the deployment variable `OS_AUTH_SIGNING_KEY_CACHE_TTL_MS` (`0` turns the cache off; a malformed value reads as `0` and logs one warning). Most session refreshes no longer pay two extra keyring reads. A key written through the process still retires the held keyring at once. Two paths still force a fresh read, at most once every 30 seconds: the in-process MCP access-token verifier, on a token signed by a key the held keyring does not carry, and now the `/get-session` `set-auth-jwt` header, on a failed JWT signature, so deleting the keyring rows after an `OS_AUTH_SECRET` change recovers that header within 30 seconds. Every other path follows the cache bound, now up to one hour: `/token`, the OIDC and MCP providers' token issuance, and a replica's `/jwks`, which keeps publishing the keys it holds until the bound lapses. To remove a signing key at once, delete its rows and restart every runtime process on every replica; see "Removing a signing key" in the environment variables reference.
