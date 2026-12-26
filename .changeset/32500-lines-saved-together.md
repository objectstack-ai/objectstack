---
"@objectstack/spec": patch
"@objectstack/objectql": patch
"@objectstack/metadata-protocol": patch
"@objectstack/rest": patch
---

A document saved with its lines stores the lines with one insert, where nothing can tell the difference (#32500).

Clause-②: no
Metadata-protocol: none

`POST /batch` stored each line by itself: its own reference check, statement and update of the parent, one after the other. On a remote database that is several round trips a line. Creates of one object that follow one another and belong to the same parent are now stored together.

- **An app needs no change, and its hooks see what they saw.** The lines go one by one, as before, on an object with a hook that can reach other records, reads `ctx.dispatch`, or runs after a row is stored; with a rule or a computed field that reads the parent's total, a permission or a sharing rule among them; or with a hook or a middleware a plugin registered for it by name.
- **A refused save says what it said**, naming the same operation: it is rolled back and run again line by line. So the hooks of that save run twice, with what the first run wrote rolled back. Where a second run would be seen (a hook of the save, or one it reaches by writing other records, sends mail, appends to a timeline or runs in process, or a plugin registered a hook for one of the objects by name), the lines go one by one and every hook runs once. The first save that meets a permission or a sharing rule on the parent's total runs twice in the same way; the object's lines go one by one from then on.
- **For a plugin author:** a hook registered in code on every object may now be handed the lines of one `POST /batch` as rows of one insert (`ctx.dispatch.mode` is `'per-row'`), as an import and `createMany` already hand them, and may run twice for a save that is refused.
- `insert` takes `listenersOfRow`, which answers the listeners of one row of a multi-row insert. The engine answers `rowsSavedTogether(object, beside)`, and the protocol gains `createRowsData`.
