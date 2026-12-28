---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): `today()` written as a seed value is the organization's day

Clause-②: no
Metadata-protocol: none

A seed value written as `today()`, `daysFromNow(n)` or `daysAgo(n)` was always counted from the UTC day, while the same expression as a field default was counted from the day in the organization's time zone. One seeded row could hold two different days. A seed value now names the day a field default of the same row names: the day in the time zone of the organization the load writes for, else the one set for the whole deployment, else UTC. A new organization has no time zone of its own when its seed loads, so it gets the deployment's. A load that names no organization, where there are several, uses the time zone of the organization a record names, and the deployment's for a record that names none.

- A seed in `upsert` or `update` mode is evaluated again each time it loads, so its rows move to that day on the next load: the next start on a single-tenant deployment, the next replay where organizations are walled off. A seed in the default mode only creates rows, so rows already stored are not changed.
- `now()` is an instant and does not depend on the time zone. Written into a `date` field it still leaves its UTC day, as in a field default; use `today()` for a day.
