---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(app-shell): two apps with the same name are two apps in the sidebar, the app menus and the command palette

Clause-②: no
Metadata-protocol: none

Two packages may each ship an app of one name, and each opens at its own address (`/apps/PACKAGE_ID`). The console knew the open app by its name alone. At the second app's address the sidebar showed the first app's name and menu, the app menu checked both rows, and choosing the other app did nothing.

The open app is now the app and its package. The sidebar shows the name and menu of the app the address names, one row is checked in the app menu, the switcher and the phone's app list, and each row opens its own app. The command palette marks one app as current, the empty report index lists the other app, a Home tile shows its own last-opened time, and signing in again returns to the app that was open last.

`/apps/NAME`, where several apps share the name, opens the one that no package id opens, since the name is its only address. Without such an app it opens the first, as before. An app whose name nobody shares behaves as before at both of its addresses, and what the browser or the server stored under its name is still read.
