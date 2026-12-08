---
'@objectstack/objectql': minor
---

fix(objectql)!: a `readonlyWhen` lock holds when its predicate is true before the write or after it, and the state machine judges the first state written onto an empty stored state as an entry

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (no-migration-prescription) No spec key, authorable spelling, export, type or stored shape is added, removed or renamed, and no stored row or column is read or rewritten, so `objectstack migrate meta` has nothing to rewrite. What narrows is the accept set of two update rules an author already declares: a `readonlyWhen` field is kept on more writes, and a `state_machine` rule that declares `initialStates` refuses more updates. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id covers either rule (not already-registered or registered); and the change is runtime enforcement of declared metadata, not an interface, a type, a member or an export (not runtime-interface-only, type-surface-only, runtime-export-retired or runtime-member-retyped). -->

**BREAKING** for an UPDATE (by id or bulk) that writes a `readonlyWhen` field, or that writes the state field of a `state_machine` rule declaring `initialStates`. No switch restores the old behaviour.

- **`readonlyWhen`.** A field's lock holds when its predicate is TRUE on the stored record before the write OR on the record the write stores. A caller's incoming value for a locked field is ignored (or, under `strictReadonlyWrites`, refused with `ERR_READONLY_FIELD_REJECTED`), as for any locked field. A bulk update keeps the field for the whole batch when it is locked in at least one matched row. A predicate that cannot be evaluated on the stored record refuses the write, as one that cannot be evaluated on the stored-after record already does (ADR-0137 D2). A value a `beforeUpdate` hook writes is still not judged.
- **`state_machine`.** On update, a non-empty state written onto an empty stored state (absent, `null` or `''`) is an entry: when the rule declares `initialStates`, it must be one of them, refused otherwise with the existing `invalid_initial_state` field code (its `constraint.allowed` lists the initial states), as on insert. The declared transitions still apply on top. A rule without `initialStates` is unchanged.
- **The fix.** A workflow that changes the state a lock reads and edits a field that state unlocks does it in two writes: change the state, then edit the field. A workflow that sets a state on a record whose state is empty writes one of the rule's `initialStates` first.
