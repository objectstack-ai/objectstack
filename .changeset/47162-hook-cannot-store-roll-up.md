---
"@objectstack/objectql": minor
---

fix(objectql)!: a `beforeUpdate` hook no longer stores its own value in a roll-up, whatever updates the parent

Clause-②: no (narrowing)
Metadata-protocol: semantic

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is that the value an app's `beforeUpdate` hook assigns to a roll-up field is not stored, on any update of the parent -->

**BREAKING** for an app whose `beforeUpdate` hook sets a roll-up (`summary`) field on purpose.

A hook such as `ctx.input.total = 999` already lost to the engine's total when a child record changed. On any other update of the parent, an edit of its note for example, the hook's value was still stored: the total stayed different from the sum of the children, and every total above it was wrong too, until the next change of a child.

- **Now:** what a `beforeUpdate` hook leaves on a roll-up field is not stored, on every update of the parent: by a person or by the system, of one record, of many by condition, with `updateEach`, or in a batch. The stored total stays as it is. Stored computed fields, validation rules and the totals above read the stored total. Every other field the hook sets is stored. Nothing is reported for the hook's value. An update by condition is still refused with `MULTI_UPDATE_HOOK_KEY_DIVERGENCE` when the hook sets the roll-up for some of the matched records and not for others, and then nothing is written.
- **The two recomputes that do not start from a child** store the sum as well: `os migrate summary-nulls`, and the recompute when a package that adds a roll-up to another package's object is switched on again. A hook of the parent could change both.
- **A caller's own value** for a roll-up is dropped and reported in `droppedFields` as before, now also where a hook sets the same field. With `strictReadonlyWrites` such a write is refused, as it is with no hook. The log line for a dropped roll-up no longer names a `beforeUpdate` hook as a way to write it.
- **Not changed:** a `beforeInsert` hook still sets the value a parent is created with. Platform code that writes a roll-up with a system context (`isSystem: true`) still stores it, and a hook does not change that value either. Application code with a system context (a hook, a flow, an action or a job) does not store one on an update: see the note "no application code stores its own value in a roll-up on an update" of this release.

The number of database statements for an update does not change: the children are not read again.

| Before | After |
|:--|:--|
| `beforeUpdate`: `ctx.input.total = ctx.input.total * 1.1` | a field of its own: `with_tax: Field.number({ expression: 'record.total * 1.1' })` |

Fix: declare a field of its own for the number, with an `expression` that reads the roll-up. The engine computes it each time the total moves. A total that a hook has already stored is put right by the next change of a child that can move it.
