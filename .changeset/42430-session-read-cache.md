---
'@objectstack/plugin-auth': patch
---

perf(auth): the "who is calling" read is held in process for up to an hour and evicted by any write to the session or its user

Clause-②: yes (widening)
Metadata-protocol: none

Every signed-in request used to read `sys_session` by token and then `sys_user` before it could answer, two serial store round trips on a hosted database, and the session controls read `sys_session` a third time. Each runtime process now holds that read, keyed by a SHA-256 of the session token, for up to `OS_AUTH_SESSION_READ_CACHE_TTL_MS` (default `3600000`, one hour; `0` turns it off and every request reads both tables as before). The value in force is logged once at startup.

- **Eviction is by write, in the engine.** Any update or delete of a `sys_session` row, or any write to a `sys_user` row, that goes through this process's data engine evicts the entries it can change before it lands: sign-out, revoke, idle and absolute timeouts, the concurrent-session cap, a password change, a ban and a deactivation fail the very next request, as before; a write made inside a transaction is evicted again when the transaction commits, and its session is not served or held in between. The once-a-minute `last_activity_at` heartbeat refreshes the held row instead of evicting it.
- **What still runs on every request.** The session's own expiry, and the idle, absolute and IP-list session limits, are judged against the held row and the clock, so no session outlives its limits because of the cache; an idle verdict reached on the held row is confirmed on the store before the session is revoked, so another instance's activity is never missed. The session controls now judge the held row instead of reading `sys_session` again.
- **What never reads from it.** Only the in-process `getSession` and the browser's `GET /get-session` are served from it. Sensitive operations, sign-out, the session lists, revoke, password change, and any `getSession` that asks `disableCookieCache: true` read the store.
- **A write made outside this process** — another replica, a rolling deploy's other container, a script writing the database — is seen up to the bound late. A host that writes those tables out of process calls the new `AuthManager#evictSessionReads({ token | tokenHash | sessionId | userId | all })` after its write.

better-auth's `cookieCache` and `secondaryStorage` stay closed: the session of record is still `sys_session`, and revocation is still one write to it.
