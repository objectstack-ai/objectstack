---
'@object-ui/app-shell': patch
'@object-ui/plugin-list': patch
---

fix(ui): the data page and the gallery open a record in a new tab

Clause-②: no
Metadata-protocol: none

On an object's data page, a Ctrl, Cmd or middle click on a record's name opens the record in a new tab, with the console's base path. It used to open in the same tab or do nothing. On a gallery card, a middle click opens what a Ctrl click opens; it used to do nothing. Where the host publishes a record's address, the card's title is now a real link, so the browser's own menu offers the new tab as well. A plain click opens the record as the view is set up, as before.
