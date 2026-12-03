---
'@object-ui/app-shell': patch
---

feat(app-shell): a conversation starred on the app's AI inquiry page (`ai:chat`) reopens on that page

Clause-②: no
Metadata-protocol: none

The interim the previous change named is over: a conversation starred on an app's AI inquiry page no longer reopens in the AI drawer.

- Starring a conversation on the page stores the page's own address for it (`/apps/APP/component/ai/chat?c=ID`). Its row in the sidebar's Favorites opens the page at that conversation, where the page's usual `?c=` checks apply, and the drawer does not open.
- A conversation starred in the drawer opens in the drawer, as before.
- A favourite saved before this change opens in the drawer, as before. Nothing stored is rewritten.

`ChatTitleBarActions` gains an optional `favoriteHref` for a host other than the drawer to name the address its favourite reopens on. The drawer passes none.

Nothing to migrate.
