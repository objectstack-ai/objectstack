---
'@objectstack/spec': minor
'@objectstack/core': patch
'@objectstack/objectql': minor
'@objectstack/plugin-security': minor
---

feat(spec): a bare day that bounds a date-time field is the day of the organization's time zone

Clause-②: yes (widening)
Metadata-protocol: semantic

<!-- adr-0087: registered bare-day-bounds-a-datetime-in-the-organization-zone -->

**Behaviour change for an organization whose effective time zone is not UTC.** The effective zone is the organization's own `localization.timezone`, else the deployment's default, so an organization that set nothing moves too when its deployment's default is another zone. A bare day (`2026-10-01`, or a macro such as `{today}`) compared with a `datetime` field by `$gte`, `$gt`, `$lt`, `$lte` or `$between` used to be read as midnight UTC. It now means that calendar day in that zone, from the day's first instant there. In Asia/Shanghai, "created today" is no longer empty for the first eight hours of the day.

It holds in every place the engine lowers a filter: `find`, `findOne`, `count`, `aggregate` (`where`, a per-aggregation `filter`, `having`), nested relation conditions, and the filters of `update` and `delete`, so a bulk change by day covers the rows a list under the same filter shows. Row access moves with it: a policy's `using` and `check`, a field permission's `when`, a membership key's `filter`, the delegator's half of a delegated read, and the access explanation.

It is one day for every kind of work an organization does: a request, a flow (its filters and its date macros), a calendar feed, a sharing rule's criteria, and the check of whether a person may read a record. Work that names no organization uses the deployment's default zone; a sharing rule that covers the whole deployment is one example. For work done for a person, a default or an autonumber that names the day follows the same zone.

Unchanged: equality with a bare day (`$eq`, `$ne`, `$in`, `$nin`), a `date` field, a comparand that is an instant, an effective zone of `UTC`, a context that already names a time zone, and an anonymous request, which stays on UTC. Analytics queries that run their own SQL still read the UTC day; they follow in a later release note.

## Migration

FROM a bare day that was meant as the UTC day TO the instant: `{ created_at: { $gte: '2026-10-01T00:00:00Z' } }` in place of `{ created_at: { $gte: '2026-10-01' } }`. For an upper bound that kept a whole UTC day, `{ $lte: '2026-10-01' }` becomes `{ $lt: '2026-10-02T00:00:00Z' }`. A filter that means the organization's own day needs no change. Check row-level security policies and bulk deletes first, then flows that filter by a day.

Record shares a sharing rule already granted are not recomputed by the upgrade, nor by a later change of the time zone. If a rule's criteria compare a `datetime` field with a bare day, evaluate the rule once after the upgrade, and again after a change of zone: `POST /api/v1/sharing/rules/:idOrName/evaluate`.

New in `@objectstack/spec/data`: `FilterLoweringOptions.dayZone` (type `FilterDayZone`), the zone together with the reader that names the declared `datetime` columns; `TEMPORAL_ZONE_AXIS` (rows of type `TemporalZoneCase`), the shared cases for a seam that takes a zone; and `zonedDateStartToUtcMs`, `calendarPartsInTz`, `calendarPartsInTzOrUtc` and `CalendarParts`, moved from `@objectstack/core`, which still exports them.
