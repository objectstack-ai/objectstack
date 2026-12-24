---
'@object-ui/types': patch
'@object-ui/core': patch
'@object-ui/react': patch
'@object-ui/components': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
---

fix(ui): a list beside the chat shows what the assistant changed, without a reload

Clause-②: yes (widening)
Metadata-protocol: none

When the assistant changed a record of the list beside the chat, the list kept the old value until the page was loaded again. Now the list reads its rows once when a turn is over, or when a write approved in the chat or on the approvals page has run. The rows stay on screen while it reads, and only a row that differs is drawn again, so scroll position, selected rows and an unsaved cell edit stay. A turn that changed nothing moves nothing; grouped lists, paged boards and Gantt charts, which read for themselves, show their usual refresh state for a moment. A browser tab nobody looks at reads once when the reader is back.

If the assistant changed the row whose cell is being edited, that row stays as it was until the edit is over, its save and any question on the way included, also when it no longer matches the list's filter. Saving asks about the conflict instead of writing over the assistant's change: a cell save is now guarded by the version of the row the edit began on, whatever the list has read since.

New public surface, all additive:

- `@object-ui/core`: `ActionWrite`, handed to every `subscribeActionWrites` listener. `announceActionWrite({ reread: true })` asks lists on screen to read again; with no argument it means what it meant.
- `@object-ui/react`: `useRereadAsked`, and `OpenRowEditsContext`, `createOpenRowEdits` (`OpenRowEdits`), by which a table tells its list which rows have an edit under way.
- `@object-ui/types` and `@object-ui/plugin-grid`: `onRowSave`, of a `data-table` and of `ObjectGrid`, is handed a fourth argument, `startedOn`, when the table has taken a newer row since the edit began. A handler that guards its own write sends the version of `startedOn ?? row`, or of `row` when that newer row is from its own save.
- `@object-ui/components`: `confirmCommit` of a table's `cellSelection` is handed the row the edit began on as a fourth argument.
