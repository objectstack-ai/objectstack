---
'@object-ui/types': patch
'@object-ui/core': patch
'@object-ui/react': patch
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
---

fix(react): Undo of an action no longer overwrites a change made after it

Clause-②: yes (widening)
Metadata-protocol: none

Undoing an `undoable` action wrote the old values back whatever had happened to the record since. When someone changed the same record after the action, pressing Undo replaced their value and said "Change undone".

Undo and Redo now send the version the record was left at as `If-Match`. If the record changed after the action, nothing is written, the later values stay, and a "Save conflict" toast says so. The refused operation leaves the undo history. Undoing several actions on one record in a row, or pressing Ctrl+Z twice quickly, works as before. A record with no `updated_at` is undone without the check, as before.

Additions:

- `UndoableOperation` has the optional members `version` and `priorVersion`, the record's version with and without the operation. A handler that builds its own undo snapshot fills them with `captureUpdateUndoVersions(rowRecord, writtenRecord)` from `@object-ui/core`; without them its undo is not checked.
- `useGlobalUndo` takes an optional `onConflict(op)`, called instead of `onUndo` / `onRedo` when the write was refused. Without it, the refusal rejects the `undo()` / `redo()` call.
- `UndoManager` has `discard(op)` and `recordVersion(op, direction, version)`.
- A list with an `undoable` action also reads each row's `updated_at`.
- The locale packs have the key `actions.undoConflict`.
