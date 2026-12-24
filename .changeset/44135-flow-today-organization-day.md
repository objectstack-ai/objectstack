---
'@objectstack/service-automation': minor
'@objectstack/spec': minor
'@objectstack/runtime': patch
---

feat(service-automation): `today()` in a flow is the organization's day, not the UTC day

Clause-②: yes (widening)
Metadata-protocol: semantic

<!-- adr-0087: registered flow-cel-days-in-the-organization-zone -->

**Behaviour change for an organization whose effective time zone is not UTC.** The effective zone is the organization's own `localization.timezone`, else the deployment's default. `today()`, `daysFromNow(n)` and `daysAgo(n)` in a flow's CEL used to name the UTC day. They now name the day in that zone, in a start condition, an edge or decision condition and every CEL value envelope. In Asia/Shanghai, a flow that runs at 01:00 no longer takes yesterday for today, and `isoDate(today())` names the same day as `{today}` in a filter of the same flow.

- A run with no user (a schedule, a record change made by a system write) reads the organization's day too. A run that names no organization uses the deployment's default zone; under the `single` tenancy posture with exactly one organization, that organization's.
- The zone is read when a run starts and again each time it resumes, so a run parked while the setting changed reads the new one.
- The preview of which flows a record update would start (`POST /api/v1/automation/_record-starts`) judges the start condition in the caller's zone, as the save does.

Three expressions still name the UTC day: a screen field's `visibleWhen`, which the browser judges as well (#44540), an approval step's `expression` approver (#44541), and the condition on an AI agent's record trigger (#44509).

Unchanged: an effective zone of `UTC`, `now()`, `isoDate(now())`, `isoDatetime(now())`, and a flow variable named `timezone`, which stays an ordinary variable.

## Migration

An expression that means the organization's own day needs no change. To keep the UTC day:

| From | To |
|:---|:---|
| `isoDate(today())` | `isoDate(now())` |
| `isoDate(daysFromNow(7))` | `isoDate(addDays(now(), 7))` |
| `today()` compared as a timestamp | `date(isoDate(now()))` |

Check first the flows whose `today()` replaced a `{TODAY()}` macro, which named the UTC day, and those that write the day into a record or send it to another system.

A flow that runs daily in the hours where the organization's day is not the UTC day shows the change once, at its first run after the upgrade: ahead of UTC no run names one of the days, and behind UTC two runs name the same day, so check those records by hand. A later change of the organization's time zone has the same one-time effect.

A flow's `schedule.timezone` decides when it runs, never which day `today()` names.

New and optional: `AutomationContext.timezone`, set by the engine and never read from a request body; `RecordUpdateStartsInput.timezone`; and `AutomationEngine.setTimezoneResolver` with its type `FlowTimezoneResolver`, which the automation plugin wires.
