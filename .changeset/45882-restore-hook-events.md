---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/lint': minor
'@object-ui/app-shell': minor
---

feat(spec,objectql): a hook can run when a record comes back from the recycle bin (`beforeRestore`, `afterRestore`)

Clause-②: yes
Metadata-protocol: added
Skills-docs: follow-up owed — skills/objectstack-data/references/data-hooks.md

A restore writes records back without running an insert hook, so a rule that an app kept in `beforeInsert` could be broken by restoring a record. Two hook events now stand around a restore. An app that lists neither keeps the behaviour it had.

```ts
defineHook({
  name: 'one_reading_per_day',
  object: 'reading',
  events: ['beforeInsert', 'beforeRestore'],
  body: { language: 'js', capabilities: ['api.read'], source: `
    if (await ctx.api.object('reading').count({ where: { day: ctx.input.day } }) > 0) {
      throw new Error('There is already a reading for this day.');
    }
  ` },
});
```

- **Both events run once for each restored record**, the deleted record first and then the records its delete took along, each on its own object.
- **`beforeRestore` can refuse the restore.** It runs for every record after the platform's own checks and before the first write. A throw answers as an insert hook's does, with the hook's code, status and sentence. Nothing is written, and the entry stays in the recycle bin.
- **`afterRestore` runs when the records and the references to them are written**, before roll-up fields are recomputed and before `data.record.restored` is announced. A throw undoes the restore.
- **The hook gets what an insert hook gets**: the whole record as input, no `previous`, the stored record as `ctx.result` on `afterRestore`, and the person who restores as `ctx.user`.
- **`beforeRestore` cannot change the record.** A hook that does is refused with the new code `ERR_HOOK_CHANGED_RESTORED_ROW`, which names the fields. Write a change from `afterRestore` through `ctx.api`. A body shared with `beforeInsert` makes its change only when `ctx.event` is `beforeInsert`.
- **Over two datasources**, or on one without transactions, a throw takes back the records and references one by one. What a hook itself wrote stays.
- `os validate` and the save of a hook refuse a condition that reads `previous` without a guard on the two events, as on an insert event. The hook inspector in Studio offers both events.

**A plugin that registered a handler under one of these two names** was told that the engine never dispatches it. The engine now calls that handler on every restore of an object it matches.
