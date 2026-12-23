---
'@objectstack/trigger-schedule': minor
'@objectstack/spec': patch
---

fix(trigger-schedule): a time-relative flow counts from the organization's day, not the UTC day

Clause-②: no
Metadata-protocol: semantic

<!-- adr-0087: registered time-relative-window-counts-from-the-organization-day -->

**Behaviour change for an organization whose effective time zone is not UTC.** The effective zone is the organization's own `localization.timezone`, else the deployment's default. A flow with `config.timeRelative` counts `withinDays` and `offsetDays` from today, and today was the UTC day. It is now the day in that zone, as it already is for the filters of the same flow. In Asia/Shanghai, a sweep at 01:00 no longer works on yesterday.

- On a `datetime` field, each day of the window runs from its first instant in that zone to its last. A `date` field is compared as the day itself.
- A sweep that declares no organization uses the deployment's default zone; under the `single` tenancy posture with exactly one organization, that organization's.
- A record is launched once per local day in range mode, where it was once per UTC day.
- `config.schedule` still decides when the sweep runs, the default included (08:00 UTC). Its `timezone` does not change which day the sweep counts from.

Unchanged: an effective zone of `UTC`, the descriptor, the cadence, the dispatch key's shape, and `maxRecords`.

`computeDateWindows` and `computeWindowClaimScopes` keep their signatures and return each window as bare days (`{ gte: '2026-10-01', lte: '2026-10-01' }`), where they returned UTC instants. They count from the UTC day of the `now` they are given.

## Migration

A flow that means the organization's own day needs no change. Where the local day differs from the UTC day at the hour a sweep runs, the first sweep after the upgrade shows it once. Ahead of UTC, an `offsetDays` flow passes over one day, so check the records on it by hand. Behind UTC, a `withinDays` flow skips one daily launch for the records it has already launched for that day.
