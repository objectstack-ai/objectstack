---
'@objectstack/spec': minor
'@objectstack/core': patch
'@objectstack/objectql': minor
'@objectstack/plugin-security': minor
'@objectstack/plugin-sharing': minor
'@objectstack/plugin-auth': patch
'@objectstack/service-analytics': minor
---

feat(spec): a bare day that bounds a date-time field is the day of the organization's time zone

Clause-②: yes (widening)
Metadata-protocol: semantic

<!-- adr-0087: registered bare-day-bounds-a-datetime-in-the-organization-zone -->

**Behaviour change for an organization whose effective time zone is not UTC.** The effective zone is the organization's own `localization.timezone`, else the deployment's default, so an organization that set nothing moves too when its deployment's default is another zone. A bare day (`2026-10-01`, or a macro such as `{today}`) compared with a `datetime` field by `$gte`, `$gt`, `$lt`, `$lte` or `$between` used to be read as midnight UTC. It now means that calendar day in that zone, from the day's first instant there. In Asia/Shanghai, "created today" is no longer empty for the first eight hours of the day.

It holds in every place the engine lowers a filter: `find`, `findOne`, `count`, `aggregate` (`where`, a per-aggregation `filter`, `having`), nested relation conditions, and the filters of `update` and `delete`, so a bulk change by day covers the rows a list under the same filter shows. Row access moves with it: a policy's `using` and `check`, a field permission's `when`, a membership key's `filter`, the delegator's half of a delegated read, and the access explanation.

It is one day for every kind of work an organization does: a request, a flow (its filters and its date macros), a calendar feed, a sharing rule's criteria, and the check of whether a person may read a record. A sharing rule packaged with an app reads the day in the organization of each record. Work that names no organization uses the deployment's default zone; under the `single` tenancy posture with exactly one organization, it uses that organization's. For work done for a person, a default or an autonumber that names the day follows the same zone. One case is not covered: `today()` in a flow's CEL expression still names the UTC day, so for the hours between the organization's midnight and UTC's, a filter value written as `isoDate(today())` names a neighbouring day. Write `{today}` in the filter instead (#44135 follows it up).

Reports follow: a chart's filter, a dataset's own filter, a measure's filter and an explicit `dateRange` window hold the days of the zone the query names, else the organization's, which is the zone their time buckets are in. The draft preview, the SQL echo and the bounds a click drills by agree with them. `engine.aggregate` reads its filters in its own `timezone` when it names one. A row-access rule keeps the organization's day whatever zone a report names.

Unchanged: equality with a bare day (`$eq`, `$ne`, `$in`, `$nin`), a `date` field, a comparand that is an instant, an effective zone of `UTC`, a context that already names a time zone, and an anonymous request, which stays on UTC.

## Migration

FROM a bare day that was meant as the UTC day TO the instant: `{ created_at: { $gte: '2026-10-01T00:00:00Z' } }` in place of `{ created_at: { $gte: '2026-10-01' } }`. For an upper bound that kept a whole UTC day, `{ $lte: '2026-10-01' }` becomes `{ $lt: '2026-10-02T00:00:00Z' }`. A filter that means the organization's own day needs no change. Check row-level security policies and bulk deletes first, then flows and reports that filter by a day.

Record shares follow at the first start after the upgrade: every sharing rule whose criteria bound a field by a day is evaluated once more, and the shares it no longer warrants are withdrawn before the server takes requests. The shares it newly warrants follow in the background once the server is up, so a record can take some minutes to reach the people it is now shared with. A packaged rule that names a day is evaluated once per organization, so that one start takes longer on a deployment with many organizations. A later change of the organization's time zone does not evaluate them by itself. After such a change, evaluate each rule that names a day (`POST /api/v1/sharing/rules/:idOrName/evaluate`); a restart does the same for the rules created in Setup.

New in `@objectstack/spec/data`: `FilterLoweringOptions.dayZone` (type `FilterDayZone`), the zone together with the reader that names the declared `datetime` columns; `TEMPORAL_ZONE_AXIS` (rows of type `TemporalZoneCase`), the shared cases for a seam that takes a zone; and `zonedDateStartToUtcMs`, `calendarPartsInTz`, `calendarPartsInTzOrUtc` and `CalendarParts`, moved from `@objectstack/core`, which still exports them.
