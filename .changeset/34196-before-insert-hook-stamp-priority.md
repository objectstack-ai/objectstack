---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint): accept an unguarded ordering over created_at / updated_at in a beforeInsert hook that runs after the audit stamp

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: updated here

A hook `condition` on a hook whose `events` include `beforeInsert` and whose `priority` is 10 or more (a hook that declares none runs at 100) may again compare `record.created_at` or `record.updated_at` with `<`, `<=`, `>` or `>=` without a `!= null` guard. `os validate` / `build` and the runtime publish gate refused it at every `beforeInsert` hook, whatever its priority. Hooks run in ascending priority and the audit stamp writes both columns on every insert at priority 10, so only a `beforeInsert` hook below 10 reads them as `null`: measured on the engine's insert path, a condition at priority 1, 5 or 9 read both `null`, and one at 10, 11, 50, 100 or none read the stamped values. At 10 the hook runs after the stamp, which is registered before any package's hooks are bound.

Still refused: the same ordering in a `beforeInsert` hook below priority 10 or on an object with an `external` binding (the platform stamps nothing there); and the publish gate still refuses, at every hook, arithmetic on either column and a `previous.` read, which is `null` on an insert. Nothing an author wrote needs a change; the upgrade guide carries the entry `before-insert-hook-stamped-column-ordering-by-priority`. The hooks and flows guides now say which comparisons need the guard.
