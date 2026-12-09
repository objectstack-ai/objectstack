---
'@objectstack/objectql': minor
---

fix(objectql)!: a `readonlyWhen` lock holds when its predicate is true before the write or after it, and the state machine judges the first state written onto an empty stored state as an entry

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered readonly-when-lock-holds-before-or-after-the-write, state-machine-entry-onto-an-empty-state -->

**BREAKING** for an UPDATE (by id or bulk) that writes a `readonlyWhen` field, or that writes the state field of a `state_machine` rule declaring `initialStates`. No switch restores the old behaviour.

- **`readonlyWhen`.** A field's lock holds when its predicate is TRUE on the stored record before the write OR on the record the write stores. The before-write view applies to the record's own fields: a predicate that reads the master-detail parent (`parent.…`) keeps being judged against the header the write lands on, on both views, as before. A caller's incoming value for a locked field is ignored (or, under `strictReadonlyWrites`, refused with `ERR_READONLY_FIELD_REJECTED`), as for any locked field. A bulk update keeps the field for the whole batch when it is locked in at least one matched row. A predicate that cannot be evaluated on the stored record refuses the write, as one that cannot be evaluated on the stored-after record already does (ADR-0137 D2). A value a `beforeUpdate` hook writes is still not judged.
- **`state_machine`.** On update, a non-empty state written onto an empty stored state (absent, `null` or `''`) is an entry: when the rule declares `initialStates`, it must be one of them, refused otherwise with the existing `invalid_initial_state` field code (its `constraint.allowed` lists the initial states), as on insert. The declared transitions still apply on top. A rule without `initialStates` is unchanged.
- **The fix.** Nothing to rewrite in metadata. Write a field that declares `readonlyWhen` once its lock is false on the stored record, and derive a value the server owns in a `beforeUpdate` hook. On a record whose state is empty, write one of the rule's `initialStates` first, or list the state among `initialStates` when it is a legitimate entry. Both rules are in the protocol-19 upgrade guide (`readonly-when-lock-holds-before-or-after-the-write`, `state-machine-entry-onto-an-empty-state`).
