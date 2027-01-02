---
'@objectstack/spec': minor
'@objectstack/runtime': minor
'@objectstack/lint': minor
'@objectstack/cli': minor
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

feat(runtime): a script body reads the working days of a span

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #48193

A hook, action or job body can now ask for the working days of a span, on the organization's working calendar:

```js
const { days } = await ctx.workCalendar.workingDays({ from: '2027-01-01', through: '2027-12-31' });
```

It needs the new capability `calendar.read`. The answer is `{ code, maintained_from, maintained_through, days }`: holidays are out, and a Saturday worked in exchange for one is in. `calendar` names a calendar by its code; left out, it is the organization's default. Until now only a formula and the approval clock could count with the calendar, so a script that planned many dates, such as a material requirement run, had to skip weekends by itself and knew no holiday.

- **Whose calendar.** The platform decides: the caller's organization in an action, the job's declared one, the record's own in a hook. The user who starts the script needs no right to read the calendar's records.
- **Refusals.** The calendar service's own codes. A span past the one the calendar is maintained for is refused with `ERR_WORK_CALENDAR_NOT_MAINTAINED`, and the error carries `maintained_from` and `maintained_through`, so the script can ask again for that part.
- **Limits.** One call covers at most 1,827 days (five years). It answers days, not hours. Inside `ctx.api.transaction` it is refused: read the days before it.
- **A flow's `script` step** still takes only `log` and `crypto.uuid`, and its refusal of `calendar.read` says what to use instead.

`os build` infers the capability from the call, `os validate` and the publish check name it when it is missing, and the Console offers it in the list of a script's capabilities.
