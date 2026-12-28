---
'@object-ui/app-shell': patch
---

fix(app-shell): a slotted record page shows the related lists it names, whatever object they are of

Clause-②: no
Metadata-protocol: none

A record page of `kind: 'slotted'` can place a `record:related_list` (or a reference rail entry) of an object that has no lookup to the record. The console never asked for that object, took it for one the environment does not have, and left the list out with no message. The record route, and a record opened in the inbox, now ask for the objects the slots name together with what they already read. An object the environment really does not register is still left out.

The command palette reads the objects behind an app's menu entries in `areas[].navigation` too; it read only the app's own `navigation`. In an app that has all its entries in areas, a search in the palette now finds the records of those objects. The palette still does not list the area entries themselves, nor their "New …" rows, and in an app with both kinds of entries it still searches only the objects of `navigation`.
