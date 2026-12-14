---
'@objectstack/plugin-auth': patch
---

perf(auth): with the sign-in lockout on, an authenticated request reads its session row once, in 3 round trips instead of 4

Clause-②: no
Metadata-protocol: none

Every door reads the session of record through `api.getSession` before its handler runs. With `lockoutThreshold` above 0, the global before-hook first read the same `sys_session` row by token to record the lockout holder, then `/get-session` read it again, one after the other. `/get-session` never opens a session, so the lock's refusal at session creation never reads that record there. The before-hook now skips it on `/get-session`. Every endpoint that can open a session keeps the read, and the lockout's refusals are unchanged. With the lockout off, nothing changes.
