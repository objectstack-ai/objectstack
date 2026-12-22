---
'@objectstack/plugin-hono-server': patch
---

perf(plugin-hono-server): `GET /auth/me/localization` no longer reads the caller's user row twice

Clause-②: no
Metadata-protocol: none

The route answered the signed-in user's language from a read of their `sys_user` row, after working out who the caller is had already read the same row. It now takes the stored language from that first reading, so a signed-in console start waits one database round less on this request.

The answer is the same: the user's own language, then the browser's, then the organization's setting, then the app's default, with the time zone and currency beside it. Nothing is kept between requests. When the grants cache and the session cache both answer the caller check, no user row has been read yet, and the route still reads it once.
