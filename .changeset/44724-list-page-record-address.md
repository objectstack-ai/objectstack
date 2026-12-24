---
'@object-ui/app-shell': patch
---

fix(app-shell): a list page that opens records as full pages opens them in its own app

Clause-②: no
Metadata-protocol: none

A list page with `recordAction: 'page'` opened `/apps/apps/OBJECT/record/ID` when the console is served under `/_console`, so the address named no app. The record now opens in the app the page belongs to. A Ctrl, Cmd or middle click opens the same address in a new tab with the console's base path, in the drawer mode too.
