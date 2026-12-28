---
'@objectstack/objectql': minor
'@objectstack/core': patch
'@objectstack/spec': patch
---

fix(objectql): a record written by a job or a system hook carries the organization's day, not the UTC day

Clause-②: no
Metadata-protocol: semantic

<!-- adr-0087: registered system-work-names-the-organization-day -->

**Behaviour change for an organization whose effective time zone is not UTC.** The effective zone is the organization's own `localization.timezone`, else the deployment's default. A record saved by a signed-in user already took `today()` from that zone. The same record saved by the system, from a job, a hook under a system write or host code with a system context, took the UTC day, so for some hours of every day the two disagreed.

A system operation now names the organization's day in:

- a field default and a formula, on a write and on a read;
- an autonumber with a date in its format;
- the object's validation rules and its field and option conditions;
- a hook's `condition` and the criteria of an assignment rule.

`ObjectQL.validate()`, the validation preview, reads the same day for a system context as the save does. This applies to `today()`, `daysFromNow(n)` and `daysAgo(n)`. `now()` is an instant and does not change.

- A system operation that names no organization uses the deployment's default zone; under the `single` tenancy posture with exactly one organization, that organization's. With several organizations, an organization named only by the row being written is not read for its zone.
- A seed written at boot stays on UTC: it runs before the settings can be read (#45050).
- A context that already carries a zone keeps it, and an anonymous request stays on UTC.
- The zone is read only for an object that can evaluate one of these. Any other system operation reads no setting.

A caller inside an open transaction reads the zone on that transaction's connection. It used to join a read already in flight, and on SQLite, which has one connection, the two could wait for each other until the pool's timeout. What a transaction reads after writing a setting or an organization is remembered for that transaction only: it used to be remembered for every caller, so a zone or a Default Organization written in a transaction that rolled back could be served for up to 30 seconds. So is a zone read that failed inside a transaction, which used to put the whole organization on UTC for as long.

What to check: a job that added or took away a day to make up for the UTC reading, and an autonumber whose counter restarts each day. At the first run after the upgrade, a dated number can carry the day before or after the one the UTC calendar gave.
