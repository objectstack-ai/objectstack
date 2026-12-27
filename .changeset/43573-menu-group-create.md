---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): a menu group can be made in the App designer and in the app's design mode

Clause-②: no
Metadata-protocol: none

In the App designer, setting a menu item's type to Group reported "children: Invalid type" at once and the app could not be saved. It now makes an empty group that saves. An item has a new Group field that moves it into a group, or out again with None. When a group with items is changed to another type, its items stay in the menu, just after it.

In the app's design mode, "Move to group" was off while the app had no group. It now ends with "New Group…", which asks for a name and makes the group with the item in it. On an item another package adds, "Move to group" is now drawn as off.
