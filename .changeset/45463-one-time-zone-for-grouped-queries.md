---
'@objectstack/metadata-protocol': minor
'@objectstack/spec': patch
'@object-ui/plugin-charts': patch
---

fix(metadata-protocol,plugin-charts): a grouped query cuts its days, weeks and months in the organization's time zone

Clause-②: no
Metadata-protocol: semantic
Ruling-ref: https://github.com/objectstack-ai/objectstack/issues/45463#issuecomment-8064482388

<!-- adr-0087: registered object-query-date-groups-in-the-organization-zone -->

**Behaviour change for an organization whose effective time zone is not UTC.** The effective zone is the organization's own `localization.timezone`, else the deployment's default. `POST /data/:object/query` with a `dateGranularity` over a `datetime` field cut its groups on UTC days. It now cuts them on the days of that zone, for every caller: a page chart over an object, the client SDK, and any program that calls the door. **Figures at the edge of a day, week, month, quarter or year move to the neighbouring group. The total over all groups does not change.** A query that cuts its groups with `having` or `limit` can keep other groups than before.

- The filter of the same query already read its days in that zone. In Asia/Shanghai, a query for December put a record of December 1, 06:00 in November; it is in December now, as on a dataset chart.
- A click on a group of a page chart lists the records of the same days.
- In a zone other than UTC only PostgreSQL groups in the database. On SQLite, MySQL, MongoDB and the memory driver the engine reads the matching rows and groups them in memory, as a dataset chart does there.

Unchanged: an effective zone of `UTC`, an anonymous request, a `date` field, `engine.aggregate` called without a `timezone` (UTC), and the MCP tool `aggregate_records` (UTC unless the call names a zone).

## Migration

A chart or a program that means the organization's own calendar needs no change. A program that corrected the UTC groups by the offset itself drops the correction. A program that keeps figures it read earlier reads them again.
