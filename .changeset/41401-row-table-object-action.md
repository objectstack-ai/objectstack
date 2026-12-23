---
'@object-ui/types': minor
'@object-ui/react': minor
'@object-ui/app-shell': minor
'@objectstack/lint': minor
---

feat(ui): a `row-table` row action runs an action an object declares

Clause-②: yes (widening)
Metadata-protocol: added

A `row-table` row action takes `type: 'object_action'`: `{ name, type: 'object_action', object: 'sys_invitation', action: 'copy_invitation_link', recordId: 'id' }`, with an optional `label` and `visible`. It runs the named action on the `object` record whose id the row holds at `recordId`, with the confirmation, inputs, result dialog, success message, `variant` and `requiredPermissions` the object declares. Before, a page wrote an `api` row action for the same endpoint and lost all of them.

The entry is offered to a caller who holds the action's `requiredPermissions`, on a row that `visible` admits and that holds an id. The record is read when the action is chosen, and the action's own `visible` and `disabled` are judged on it: when either says no, a toast says so and nothing runs. The keys of a `url` or `api` action are refused on this type, because the declared action already says them.

`os validate`, `os build` and `os lint` refuse an `action` the named object does not declare (`action-name-undefined`). Saving a page over the metadata API reports the same miss as a warning. An object the stack does not define is not judged.

`@object-ui/react` exports `useElementApiReread()`, the page's re-read signal, for a block that runs a write itself.

In `@object-ui/types`, `RowTableRowAction` was an interface and is now a union of `RowTableRequestRowAction`, the shape it had, and `RowTableObjectRowAction`, the new one. TypeScript code that reads `target` from a `RowTableRowAction` checks `type` first, and an interface that extended it extends `RowTableRequestRowAction` instead.
