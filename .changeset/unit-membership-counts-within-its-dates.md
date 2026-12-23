---
'@objectstack/core': patch
'@objectstack/platform-objects': patch
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-approvals': patch
---

feat(security)!: a business unit membership counts within its dates

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — the published skills name business units in lists and teach neither the membership rows nor their dates; `content/docs/permissions/administrator-guide.mdx` carries the rule

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or export is removed or re-shaped, and no stored row is converted: every sharing rule, queue, approval step and delegated scope parses and names its unit as before. What narrows is which rows of `sys_business_unit_member` count; whose date is wrong is the deployment's own data, corrected by hand -->

**BREAKING** a membership of a business unit (`sys_business_unit_member`) whose **Effective To** has passed, or whose **Effective From** has not come, no longer counts anywhere: it answers as if the row were deleted. The period is half-open, from Effective From until Effective To, and an empty date is open. Until now the two dates were stored and these readers did not ask them.

**Where a person stops being in the unit outside the dates:**

- a sharing rule to `business_unit` or `unit_and_subordinates`, and a queue with such a member: what it shares, who may read and take what is parked in it, and whom an assignment rule (`least_loaded`, `round_robin`) hands a record to;
- a `department` approver: the people asked by a request opened from then on. A step nobody can answer keeps the answer it had for an empty unit: an administrator decides it;
- delegated administration: a delegate gives a position or a permission set only to people whose membership in the delegated range counts today, and a position held without a unit is delegated in the units its holder belongs to today;
- the primary unit on the user (`primary_business_unit_id`).

**What stays:**

- an approval request that is open keeps its approver: reassign it if somebody else should decide;
- a delegate still removes the assignments and direct grants of a person whose membership ended;
- a sharing rule or a queue that names a position follows the assignment's `valid_from` / `valid_until`, as before.

**When a date passes with no write**, a background pass in `@objectstack/plugin-sharing` follows it within about five minutes, for the records a sharing rule gave and for the primary unit. It is the job `sharing_passed_dates_recompute` on the `job` service, on one node of a cluster. It recomputes the people whose date passed since its last run, for unit memberships and position assignments, and nobody else; a run that failed or did not happen is caught up. Everything else above asks the dates when it is asked. Saving a date that has passed takes the shared records away before the save returns. Without a job service the dates are followed at each start, and the server log says so.

**Before upgrading**, look at the memberships that have ended or not begun, and correct a date that is wrong: its person loses what the unit gives at the first start on this version. `os migrate record-depth` gives their number, and names the people among them who own records.

`@objectstack/core` exports the rule as `isUnitMembershipActive`, with `UNIT_MEMBERSHIP_DATE_COLUMNS` and the type `UnitMembershipDates`. A plugin that reads `sys_business_unit_member` itself to decide who is in a unit should ask it.
