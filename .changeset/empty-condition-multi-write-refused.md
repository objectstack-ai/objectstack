---
'@objectstack/objectql': patch
---

fix(objectql)!: a `multi: true` update or delete whose condition is `undefined` or `null` is refused instead of reaching every row

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or stored value changes and no metadata is converted; what narrows is the answer of an engine call whose condition is present but empty, and whether that call meant every row or lost its condition is the author's to say, by hand -->

**BREAKING** for a script, hook, action, plugin or host that calls the engine's `update` or `delete` with `multi: true` and a condition that is present but empty: `where: undefined`, `where: null`, or the same under the `filter` spelling. It updated or deleted every row of the object and answered success. It is now refused with `INVALID_FILTER` / 400 before any hook or driver runs, and no row changes.

- **The fix.** Give the condition: check the variable it is read from. To write every row on purpose, write `where: {}` or leave the condition out.
- **Unchanged.** No condition key at all, `where: {}` and `where: []` still reach every row in scope. An update whose payload names an `id` still writes that one row. Reads still take `null` as no filter. A flow's `update_record` / `delete_record` node with `multi: true` and no `filter` still covers every record.
- On comments and attachments an explicit `where: null` was already refused; the refusal is now this one. A multi write with no condition there is refused as before.
