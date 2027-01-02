---
"@objectstack/spec": minor
"@objectstack/service-job": minor
"@objectstack/runtime": minor
"@objectstack/trigger-schedule": minor
"@object-ui/app-shell": patch
---

feat(jobs): a cron schedule can run on its organization's clock, `timezone: 'organization'`

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #48420

A job or a scheduled flow could only name a fixed IANA zone, which an app that is
installed for many customers does not know. It now takes the reserved value
`'organization'` too:

```ts
schedule: { type: 'cron', expression: '0 9 * * *', timezone: 'organization' }
```

The expression is read in the time zone of the one organization the job or flow
runs as, the zone a job body reads as `ctx.timezone`. When that organization's
Localization setting changes, the next run already follows it, on every server and
with no restart. Every due time inside the hours between the old and the new zone can
be missed or come again at that change, and at each further one. A schedule that names
a zone, or none, runs as before.

`@objectstack/spec/system` exports the value as `ORGANIZATION_TIME_ZONE`. For an
implementation of `IJobService`: `JobSchedule` has an optional `organization`, and a
handler's context an optional `schedule`, the schedule as it is armed. One that does
not serve the value must reject the schedule.
