---
"@object-ui/components": patch
"@object-ui/plugin-grid": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

On an object's list with rows selected, the search panel (⌘K / Ctrl+K) leads with the actions of the selection bar and runs them on those rows.

Clause-②: yes (widening)
Metadata-protocol: none

- The group is named for the count, and each row says how many records are selected. It holds every action the selection bar draws, its More menu included, in the bar's order, with the same label, icon, disabled reason, confirmation and parameter dialog. With nothing selected there is no such group.
- The input shows a chip with what the rows act on: the number of selected records on a list, the record's name on a record page.
- The "Current page" group is now "This record" on a record page and "Current view" on a list, where "Add view" stands before the favorites entry. The input's hint reads "Search, or type what you want to do…", and the footer says that the arrow keys select.
- `@object-ui/components` adds `useReportListSelection` and `useListSelection` with the type `ListSelection`, and `createDrawnActionsStore` with the type `DrawnActionsStore`.
- `@object-ui/i18n`: `console.commandPalette` adds `thisRecord`, `currentView`, `selectedRows`, `onSelectedRows`, `selectionChip` and `moveHint` in every pack. `currentPage` stays in the packs; the panel no longer reads it.
