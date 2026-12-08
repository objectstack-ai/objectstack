---
'@objectstack/plugin-auth': patch
---

Clause-②: no
Metadata-protocol: none

The JWT signing keyring (`sys_jwks`) is now held for up to one hour by default instead of 30 seconds, configurable with the deployment variable `OS_SIGNING_KEY_CACHE_TTL_MS` (`0` turns the cache off; a malformed value reads as `0` and logs one warning). Most session refreshes no longer pay two extra keyring reads. A key written through the process still retires the held keyring at once. A token signed by an unknown key still forces a fresh read at most once every 30 seconds, and a failed JWT signature now does the same, so deleting the keyring rows after an `OS_AUTH_SECRET` change recovers signing within 30 seconds. To remove a signing key at once, delete its rows and restart every runtime process; see "Removing a signing key" in the environment variables reference.
