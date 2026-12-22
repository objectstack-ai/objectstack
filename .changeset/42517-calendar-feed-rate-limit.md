---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): the calendar feed limits how often one link may be read, and no longer serves a reduced calendar when the object's metadata cannot be read

Clause-②: no
Metadata-protocol: none

One calendar subscription link (`GET /api/v1/calendar-feeds/:token/calendar.ics`) now answers at most 10 reads per 60 seconds. Past that it answers `429 RATE_LIMIT_EXCEEDED` with `Retry-After` and `Cache-Control: no-store`. Each link counts on its own, whatever address reads it, and a token no link carries is never counted: it still answers the same `404`. The limit is always on and has no setting. It counts in the kernel `cache` service when one is registered, so several nodes hold one limit, and in each process otherwise.

When the metadata of the view's object cannot be read, the feed now answers `500` instead of a calendar without the object's field types and name field, so a calendar app keeps its last good copy. An object the metadata service does not hold is served as before.
