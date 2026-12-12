---
'@objectstack/client': patch
'@object-ui/core': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
---

feat(console): members delete their own tasks and notes through the owner's delete doors

Clause-②: yes (widening)
Metadata-protocol: none

A member holds no delete permission on tasks and notes, so the console offered them no Delete on a task or note they wrote. It now offers Delete on the member's own tasks and notes and sends it to the owner's delete door, `DELETE /api/v1/work/tasks/:id` or `/api/v1/work/notes/:id`. This applies to the record page's menu, a list row's menu and the list's selection. Another member's row still offers no Delete, and the door refuses it if it is asked anyway. A caller who has the delete permission deletes through the data door as before, and so does everyone on any other object. The confirmation says the delete cannot be undone, which is true: these rows never enter the recycle bin.

What is added, with nothing existing removed or re-typed:

- `@objectstack/client`: `client.work.tasks.delete(id)` and `client.work.notes.delete(id)`. Each resolves to `{ id, deleted: true }`. A refusal rejects with the door's `code` and `httpStatus`: `PERMISSION_DENIED` / 403 for another member's row, and `RECORD_NOT_FOUND` / 404 for a row the caller cannot read. The `WorkApi`, `WorkOwnRowDoor` and `WorkRowDeleteResult` types are exported.
- `@object-ui/core`: the affordance-to-grant map adds the rows `recordDeleteOwn`, `rowDeleteOwn` and `listBulkDeleteOwn`, each asked of the create grant. It also adds `OWN_ROW_DELETE_DOORS`, `resolveOwnRowDelete` and `ownsOwnRowDoorRow`. `recordDelete.run` takes an optional `deleteOwn` dependency, which sends every row of the request through the door.
- `@object-ui/app-shell`, `@object-ui/plugin-grid` and `@object-ui/plugin-list` read these rows; their public exports do not change.
