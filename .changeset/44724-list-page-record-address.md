---
'@object-ui/app-shell': patch
---

fix(app-shell): a list page that opens records as full pages opens them in its own app

Clause-②: no
Metadata-protocol: none

A list page with `recordAction: 'page'` opened `/apps/apps/OBJECT/record/ID` when the console is served under `/_console`, so the address named no app. The record now opens in the app the page belongs to. A Ctrl, Cmd or middle click on the record's name opens the same address in a new tab with the console's base path, in the drawer mode too; in the grid such a click used to open the record in the same tab or do nothing. The row menu of these grids now offers the new tab as well.
