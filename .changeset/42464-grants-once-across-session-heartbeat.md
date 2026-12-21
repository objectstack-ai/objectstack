---
'@objectstack/core': patch
---

fix(core): a signed-in request resolves its caller's permissions once, also on the request that writes the session activity heartbeat

Clause-②: no
Metadata-protocol: none

The session read writes `sys_session.last_activity_at` once a minute per active session. The request-scoped grants memo counted that write as a possible permission change, so after any idle of a minute or more the request carrying it, and every request resolving beside it on the same engine, read the caller's grants a second time (six more statements per request). The memo now leaves `sys_session` writes out, as the cross-request grants cache already does (ADR-0127 D8): the permission envelope reads nothing from that table.

A write to any other object, a write still in flight, a non-`write` epoch bump (a declared permission set, a peer's hint) and a validity boundary still make the request read the grants afresh, and the write mark the session-read memo uses still counts `sys_session` writes.
