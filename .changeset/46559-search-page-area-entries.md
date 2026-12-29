---
'@object-ui/app-shell': patch
---

fix(app-shell): the full search page lists the entries of an app's areas

Clause-②: no
Metadata-protocol: none

In an app whose menu is divided into areas, the full search page (`/apps/APP/search`) listed none of the areas' entries and searched only the objects of the app's `navigation`. It now lists what the command palette lists: the entries of every area the sidebar offers the reader, each with its area's name under it (`Sales › Partners`), and what the app keeps in `navigation` beside its areas under *Other*. Its record search covers all those objects. An area's name finds its entries, an entry that two areas hold is listed once for each, and opens in the area its card names. A reader who sees only one area reads no area name.

In an app that lists objects in its menu and shows this reader none of them, the page and the command palette (⌘K) no longer search records at all. They used to search every object the Console had loaded for the app, the hidden ones included. An app without any object entry is still searched over all of them.

The page also leaves out a documentation entry the reader may not read, as the sidebar does.
