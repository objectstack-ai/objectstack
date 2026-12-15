---
'@objectstack/skills': patch
---

fix(skills): objectstack-formula teaches the day-offset refusal and the injected columns the null-guard check judges

Clause-②: no
Metadata-protocol: none

Two refusals the build already makes are now taught in `objectstack-formula`:

- Trap 5: `daysFromNow(n)` and `daysAgo(n)` take whole days as an int, never a field. A number-valued field handed to either is refused as `day-offset-number-field`; write `daysFromNow(int(record.n))` or `addDays(today(), record.n)` (`-record.n` for `daysAgo`). Any other field is refused as `day-offset-field`; pass an int literal or a number read through `int(…)`.
- Trap 1: the null-guard refusal also covers a `requiredWhen` predicate, and it judges the injected system columns a write can hold null in (`organization_id`, `owner_id`, `created_by`, `updated_by`, `owning_business_unit_id`, `queue`) beside the declared fields. An ordering or arithmetic read of one needs a `!= null` test in the same branch.

To pay for the new text, three sentences that repeated teaching found elsewhere in the same file are gone (the nullable clause of first check 2, the spelled insert guard in trap 3, the `timestamp(s)` sentence in trap 5), and one flow sentence in trap 1 is shorter. The entry file ends a little longer than it was.

Nothing an author can write changes.
