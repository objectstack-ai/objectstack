---
'@objectstack/service-analytics': patch
---

An analytics query without a `timezone` labels its days in the organization's time zone

Clause-②: no
Metadata-protocol: none

**What you may see:** other date labels, and other totals under them. In an
organization outside UTC, `POST /api/v1/analytics/query` without a `timezone`
filtered on the organization's days but labelled its day, week, month, quarter
and year groups in UTC. A record of 11 March, 01:00 in Asia/Shanghai, stood
under 10 March. It now stands under 11 March, the same as on dashboards and
reports, which were right before.

A window such as `dateRange: 'today'` had the same fault, and now means the
organization's today.

Nothing changes for an organization on UTC, for an anonymous request, or for a
query that names its own `timezone`. To keep the old labels, send
`"timezone": "UTC"`; the days of the filter are then UTC days too.

On SQLite and MySQL, `POST /api/v1/analytics/sql` for such a date group now
answers `501 NOT_IMPLEMENTED`, as it already did when the query named that zone:
the server groups those records itself, so there is no statement to show. On
those databases the query reads the matching records to group them, as the
dataset query does, so a configured row budget (`OS_DATA_*`) counts them.
PostgreSQL still groups in the database.
