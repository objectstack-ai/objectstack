---
'@objectstack/trigger-record-change': minor
'@objectstack/plugin-approvals': minor
'@objectstack/spec': minor
---

feat(approvals): `today()` in an approval step's `expression` approver is the organization's day, not the UTC day, and the new agent record trigger reads that day too

Clause-②: yes (widening)
Metadata-protocol: semantic

<!-- adr-0087: not-required (already-registered flow-cel-days-in-the-organization-zone) this change extends that unreleased entry to an approval step's expression approver; the agent's record trigger is new in this release and has no earlier behaviour to migrate -->

The effective zone below is the organization's own `localization.timezone`, else the deployment's default. `today()`, `daysFromNow(n)` and `daysAgo(n)` name the day in that zone.

- **Behaviour change: an approval step's `expression` approver**, for an organization whose effective zone is not UTC. The three functions still named the UTC day here. They now read the zone of the flow run, so an approver chosen by a date rule and a condition of the same flow name one day. The people are chosen once, when the step opens its request. A decision, a reassignment or an escalation never evaluates the expression again.
- **How the new record trigger of an AI agent reads the day.** The `condition` of an agent's `trigger` is judged after the save in the zone a flow started by the same save reads: that of the save's organization. In Asia/Shanghai, a save at 01:00 on 2 October reads 2 October as today. The trigger is new in this release, so no existing agent changes.

A zone that cannot be read is UTC, as it is for a flow: the save or the step goes on, and the log says so.

Unchanged: an effective zone of `UTC`, `now()` and `isoDate(now())`.

## Migration

This concerns approver expressions. One that means the organization's own day needs no change. To keep the UTC day, read it off the instant: `isoDate(now())` in place of `isoDate(today())`, and `date(isoDate(now()))` where `today()` is compared as a timestamp.

New and optional: `ApproverExpressionContext.timezone` and the `timezone` that `ApprovalService.openNodeRequest` takes, set by the approval step from the run and never read from a request body; and a third argument, `context`, on `AgentConditionEvaluator.evaluateCondition`.
