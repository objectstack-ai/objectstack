---
'@objectstack/trigger-record-change': minor
'@objectstack/plugin-approvals': minor
'@objectstack/spec': minor
---

feat(triggers): `today()` in an agent's record trigger and in an approval step's `expression` approver is the organization's day, not the UTC day

Clause-②: yes (widening)
Metadata-protocol: semantic

<!-- adr-0087: not-required (already-registered flow-cel-days-in-the-organization-zone) this change extends that unreleased entry to the two places it covers -->

**Behaviour change for an organization whose effective time zone is not UTC.** The effective zone is the organization's own `localization.timezone`, else the deployment's default. In these two places `today()`, `daysFromNow(n)` and `daysAgo(n)` still named the UTC day. They now name the day in that zone, as the rest of a flow does.

- **An AI agent's record trigger.** The `condition` of an agent's `trigger` reads the zone a flow started by the same save reads: that of the save's organization. In Asia/Shanghai, a save at 01:00 no longer takes yesterday for today, so an agent that starts "when the date is today" starts on that day.
- **An approval step's `expression` approver.** It reads the zone of the flow run, so an approver chosen by a date rule and a condition of the same flow name one day. The people are chosen once, when the step opens its request. A decision, a reassignment or an escalation never evaluates the expression again.

A zone that cannot be read is UTC, as it is for a flow: the save or the step goes on, and the log says so.

Unchanged: an effective zone of `UTC`, `now()` and `isoDate(now())`.

## Migration

An expression that means the organization's own day needs no change. To keep the UTC day, read it off the instant: `isoDate(now())` in place of `isoDate(today())`, and `date(isoDate(now()))` where `today()` is compared as a timestamp.

New and optional: `ApproverExpressionContext.timezone` and the `timezone` that `ApprovalService.openNodeRequest` takes, set by the approval step from the run and never read from a request body; and a third argument, `context`, on `AgentConditionEvaluator.evaluateCondition`.
