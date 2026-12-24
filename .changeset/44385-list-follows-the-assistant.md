---
'@object-ui/core': patch
'@object-ui/react': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
---

fix(ui): a list beside the chat shows what the assistant changed, without a reload

Clause-②: yes (widening)
Metadata-protocol: none

When the assistant changed a record of the list beside the chat, the list kept the old value until the page was loaded again. Now the list reads its rows once when a turn is over, or when a write approved in the chat or on the approvals page has run. The rows stay on screen while it reads, and only a row that differs is drawn again, so scroll position, selected rows and an unsaved cell edit stay. A turn that changed nothing moves nothing. A browser tab nobody looks at reads once when the reader is back.

If the assistant changed the row whose cell is being edited, that row stays as it was until the editor closes, and saving asks about the conflict instead of writing over the assistant's change.

New public surface, all additive:

- `@object-ui/core`: `ActionWrite`, handed to every `subscribeActionWrites` listener. `announceActionWrite({ reread: true })` asks lists on screen to read again; with no argument it means what it meant.
- `@object-ui/react`: `useRereadAsked`, and `OpenRowEdit`, `OpenRowEditsContext`, `createOpenRowEdits` (`OpenRowEdits`), by which a grid tells its list which row is being edited.
