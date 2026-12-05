---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): list pages lift record_row actions without a selection column

Clause-②: no
Metadata-protocol: none

On an object's list page the rows draw no actions of their own: one selected row brings up its actions in the selection bar. A list with no selection had no way to select a row, so its declared row actions (`locations: ['record_row']`) could be reached only through the row's right-click menu. Setup lists such as sessions, invitations and API keys were affected: their rows had no checkbox and no selection bar, so Revoke session, Copy invitation link and Revoke API key were hidden.

- A list page grid whose view declares no `selection` (and no legacy `selectable`), and whose bulk actions open no selection, now lets you select one row at a time when a row on screen offers a declared row action. Selecting a row brings up its actions in the selection bar.
- A list page grid whose view switches selection off (`selection: { type: 'none' }`, or legacy `selectable: false`) draws the row's own actions menu at the end of each row instead, because no selection can show them there.
- Nothing changes on a list whose rows offer only the built-in Edit or Delete, or nothing at all. The same goes for a view that declares its own selection, and for a grid outside a list page (a related list, a page block, the record drawer).
