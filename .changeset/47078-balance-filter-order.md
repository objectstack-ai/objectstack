---
'@objectstack/service-analytics': patch
---

fix(service-analytics)!: a balance over a filter whose period starts after it ends is refused, and so is a range of date macros that is always the wrong way round

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling, export or stored shape is removed or renamed, and no stored row is read or rewritten by an upgrade. What narrows is the accept set of two query arguments: a period that holds no moment on any day is refused where it was answered. -->

**BREAKING** accept-set narrowing of a dataset query, in two places. No switch restores the old behaviour. It ships as `patch` because it is not a metadata-protocol change. Both answer `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED`, and the message names both ends as they were written.

- **A balance over such a filter.** A selection with a `balance` measure and `runtimeFilter: { posted_on: { $gte: '2026-03-31', $lte: '2026-03-01' } }` answered an opening and a closing that belong to no period. A dashboard whose reader types the two dates the wrong way round sends this. Judged are the two bounds of one condition (`$between` included). Two conditions that do not meet, such as a widget's own dates and the dashboard's, are still answered, and so is such a filter without a balance: it matches nothing.
- **A range of two date macros that is the wrong way round on every day,** such as `['{today}', '{7_days_ago}']`, in `timeDimensions[].dateRange` and in the filter above. `['{current_month_start}', '{yesterday}']` is empty only on the 1st of a month and is still answered. Not judged, and answered as before: a macro beside a plain date; a macro whose name is longer than 32 characters; the start or end of a week beside a month, quarter or year when the two come within six days of each other, such as `['{next_week_start}', '{current_month_start}']`; and, in one `timeDimensions` list or one balance filter, every pair of macros after the first four different ones, which count whether they are in order or not.

Fix: put the earlier date first. A client that reads date macros itself and sends plain days should send a macro period as it was written, so that one which is only empty today is answered.
