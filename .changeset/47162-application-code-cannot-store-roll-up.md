---
"@objectstack/objectql": minor
"@objectstack/lint": minor
"@objectstack/spec": minor
---

fix(objectql)!: no application code stores its own value in a roll-up on an update, with a system context or without

Clause-②: no (narrowing)
Metadata-protocol: semantic

<!-- adr-0087: registered application-code-roll-up-update-not-stored -->

**BREAKING** for an app whose hook, flow, action or job updates a roll-up (`summary`) field on purpose, and for one that writes back a whole record it has read, the roll-up included: the stored total stays as it is, but each such write now logs a line, and with `strictReadonlyWrites` it is refused.

A person's update never stored a roll-up. Application code that ran with a system context still did: the total stayed different from the sum of the children, and every total above it was wrong too, until the next change of a child.

- **Now:** on an update, the value that a hook, a flow, an action or a job sends for a roll-up field is dropped, whatever it runs as: `runAs: 'system'`, `ctx.api.sudo()`, a system context the hook inherits, an action's `ctx.api` and `ctx.engine`, a job's `ctx.api`. It holds for an update of one record, of many by condition, with `updateEach`, in a batch, and for the update half of an upsert. The other fields of the write are stored.
- **Options are taken by name:** `ctx.api.object(…)` hands on the string-named keys of the options or the query it is given, on each method that takes one. Every documented option has such a name.
- **The drop is reported:** `droppedFields` and `onFieldsDropped` name the field with the reason `readonly`, a flow step carries a warning, and one log line names the field, the object and the kind of code. With `strictReadonlyWrites` the write is refused with `ERR_READONLY_FIELD_REJECTED` and nothing is stored.
- **Build checks:** `flow-update-summary-field` now also reports an `update_record` step that runs as `runAs: 'system'`. It no longer tells you to run the flow as the system. Two new warnings report the same write in code: `hook-api-update-summary-field` and `action-api-update-summary-field`. A warning blocks no build, but `os validate --strict` and `os lint --strict` exit 1.
- **`os migrate meta`** lists the change as a manual step (`application-code-roll-up-update-not-stored`), with what to write instead.
- **An import started by a job** is a write of that job: a roll-up value in it is dropped on an update and reported on the row, also with `treatAsHistorical: true`.
- **Not changed:** the engine's own recompute, `os migrate summary-nulls`, the recompute when a package is switched on again, a historical import that the platform runs, and other platform code. A create still stores the value that a `beforeInsert` hook or a system create gives the field.

In-process code that is handed the engine itself, or that passes a context object it wrote itself (`{ isSystem: true }`), counts as platform code, as before.

The number of database statements for an update does not change.

| FROM | TO |
|:--|:--|
| `ctx.api.object('order').update({ id, total: total * 1.1 })` in a hook with `runAs: 'system'`, an action or a job | a field of its own: `with_tax: Field.number({ expression: 'record.total * 1.1' })` |
| `update({ ...record, note })` in application code, with the whole `record` it has read | `update({ id: record.id, note })`: only the fields that change |
| an `update_record` step with `fields: { total: … }` in a flow with `runAs: 'system'` | the same field of its own; take `total` out of the step |

Fix: declare a field of its own for the number, with an `expression` that reads the roll-up, and take the roll-up out of the write. The engine computes the field each time the total moves. A total that application code has already stored is put right by the next change of a child that can move it.
