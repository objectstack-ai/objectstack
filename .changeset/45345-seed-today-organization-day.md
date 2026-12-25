---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): `today()` written as a seed value is the organization's day

Clause-②: no
Metadata-protocol: none

A seed value written as `today()`, `daysFromNow(n)` or `daysAgo(n)` was always counted from the UTC day, while the same expression as a field default was counted from the day in the organization's time zone. One seeded row could hold two different days. A seed value now names the day a field default of the same row names: the day in the time zone Settings holds for the organization the row is written for, else the one set for the whole deployment, else UTC. This holds for the seed an app loads at boot, the seed of each new organization, a package install and a publish.

- A seed in `upsert` mode is evaluated again on every start, so its rows move to the organization's day on the next start. A seed in the default mode only creates rows, so rows already stored are not changed.
- `now()` is an instant and does not depend on the time zone. Written into a `date` field it still leaves its UTC day, as in a field default; use `today()` for a day.
