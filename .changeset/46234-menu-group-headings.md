---
'@object-ui/app-shell': patch
'@object-ui/layout': patch
---

feat(layout): a menu's group headings are easier to read and say where the current page is

Clause-②: yes (widening)
Metadata-protocol: none

- The heading of a first-level group in the app menu and in Studio's menu is in a stronger grey. Closed groups stand closer together, and an open group has a little room under its heading. Favorites and Recent follow it.
- The group that holds the current page has the strongest heading, open or closed. While it is closed, a screen reader hears that it is the current one.
- A closed first-level group no longer shows how many entries it holds.

A group inside a group, the pages' rows and the collapsed icon rail look as before. `NavigationGroupSection` takes two new optional properties, `holdsCurrent` and `nested`; it draws `closedCount` for a nested group only. No app has to change.
