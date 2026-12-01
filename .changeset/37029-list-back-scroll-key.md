---
'@object-ui/plugin-list': patch
---

fix(plugin-list): browser Back to a scroll-loaded list restores the rows and the position it left, as the record page's close button does

Clause-②: no
Metadata-protocol: none

A list that loads as it scrolls keeps its position and the rows it held under a key naming the list's address. That key now leaves out the record drawer's `recordId` and `recordObject` parameters. The drawer opens over the list without remounting it, so a record opened while the drawer was open left a history entry carrying the drawer: browser Back returned to that address, missed the kept position and showed the list's first window at the top, while the record page's close button, which returns to the list without the drawer, restored it. A list that first mounted under an open drawer kept its position under the drawer's address and lost it on every return. Every other address parameter still keys the list.
