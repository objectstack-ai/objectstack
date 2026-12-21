---
'@objectstack/core': patch
---

A signed-in request resolves its caller's permissions once again after the user has been idle for a minute or more. The session activity heartbeat that the session read writes (`sys_session.last_activity_at`, once a minute per session) used to count as a permission change, so the request carrying it, and every request resolving beside it, read the caller's grants a second time. The request-scoped grants memo now leaves `sys_session` writes out, as the cross-request grants cache already does (ADR-0127 D8); a write to any other object, or a non-write invalidation, still makes the request read the grants afresh.
