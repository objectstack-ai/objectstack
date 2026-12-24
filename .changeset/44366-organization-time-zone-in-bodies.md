---
'@objectstack/runtime': patch
---

feat(runtime): a hook, action or job body reads its organization's time zone as `ctx.timezone`

Clause-②: yes
Metadata-protocol: none

A body had no way to learn the organization's time zone, so one that turned a moment into a day used UTC and named the wrong day for some hours of every day. `ctx.timezone` is now an IANA name in every hook, action and job body: the environment's `OS_LOCALIZATION_TIMEZONE`, else the organization's setting, else the deployment's, else `UTC`. It needs no capability, and the body can only read it:

```js
const today = new Intl.DateTimeFormat('en-CA', { timeZone: ctx.timezone }).format(new Date());
```

This is the day `today()` answers in a formula for a signed-in user of that organization. An inline hook `handler` run in process has the same key; an action `handler` registered in code does not.

A job reads the zone of its organization, not the `timezone` of its schedule. In a record that a job, or a hook under a system write, saves or reads, a formula, a default value or an autonumber that names the day still uses the UTC day.
