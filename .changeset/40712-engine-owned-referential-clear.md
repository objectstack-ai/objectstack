---
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
---

fix(security): deleting a record clears the references to it on engine-owned tables

Clause-②: yes (widening)
Metadata-protocol: none

Deleting a record clears every optional lookup that points at it (`deleteBehavior: 'set_null'`). When the referencing table was engine-owned (`managedBy: 'engine-owned'`, such as a delivery outbox), plugin-security's ADR-0103 write guard refused that clear as a member's write to an engine-owned table, so the whole delete answered 403 PERMISSION_DENIED as soon as one row referenced the record. The guard now admits the engine's own clear, and only it (ruling record 7879607008).

- `@objectstack/objectql`: `OperationContext` gains an optional `referentialClear: { id, field }`. `update()` sets it only on the engine's own referential write (the delete walk's `set_null` clear, the recycle-bin restore's re-link), copied from the engine's module-private option. No caller, door or hook's `ctx.api` write can set it; the `__referentialFieldClear` context key that a hook's nested write inherits is not it.
- `@objectstack/plugin-security`: `assertEngineOwnedWriteAllowed` takes an optional fourth argument, the operation's `referentialClear` and patch, and admits a user-context write to an `engine-owned` object when it is that clear: an `update` whose patch writes the cleared lookup and nothing else (the row's own `id` aside). Every other user-context write to an engine-owned table is refused as before, an inherited context key, a wider patch, a delete or an insert included. `append-only` and `synced` tables keep refusing the clear, since their rows are never rewritten by a member's action. Field-level security and row-level security on the cleared row still apply, as #12597 left them.

Nothing to migrate.
