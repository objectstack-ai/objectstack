---
'@objectstack/core': patch
'@objectstack/service-analytics': patch
'@objectstack/driver-memory': patch
---

fix(service-analytics,driver-memory)!: a dataset query whose `dateRange` starts after it ends is refused

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling, export or stored shape is removed or renamed, and no stored row is read or rewritten by an upgrade. What narrows is the accept set of one query argument: a window that ends before it starts, which holds no moment, is refused where it was answered. -->

**BREAKING** accept-set narrowing of `timeDimensions[].dateRange`, for an explicit `[start, end]` only. No switch restores the old behaviour. It ships as `patch` because it is not a metadata-protocol change.

- **FROM:** `['2026-12-31', '2026-12-01']` answered 200: no rows where rows are counted, and believable wrong numbers for a measure with a `balance` at the start or the end of the period.
- **TO:** it answers `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED`, and the message names both dates as they were asked and says to put the earlier one first. A report shows that message.
- **How the two are compared:** two days as days, two instants as times whatever offsets they are written with. A day beside an instant is refused only when it is the wrong way round in every time zone.
- **Unchanged:** a single day written as both bounds, the presets, and a bound that is not a date.

`@objectstack/core` exports the check as `assertDateRangeOrder`, and its conformance cases as `ANALYTICS_DATE_RANGE_REVERSED`, so that every analytics backend refuses alike.

Fix: put the earlier date first.
