---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(workbench): the sidebar's Favorites list the menu items starred in each app

Clause-②: yes
Metadata-protocol: none

- The workbench's sidebar lists the menu items a person starred in every app they can open, up to eight, each on a tile in its app's colour with the entry's current label. It used to list starred records, dashboards and other content, and no app's menu items. Only entries the person can still see in that app are listed. A phone's drawer lists them too.
- **All favorites** in the workbench holds every favorite, grouped by app, and counts menu items and content each against its own limit of 20. A menu item that is gone, or hidden from the person, is dimmed there with a remove control. One that works only from its own app's menu says so.
- A starred menu item belongs to its app: starring one no longer stars an entry with the same id in another app. Favorites stored before keep working and are not rewritten.
- A business app's sidebar is unchanged.
- `useNavPins()` takes an optional `{ app, apps }`, and `FavoriteItem` gains the optional `app`. New text keys: `sidebar.favoriteMenuItems`, `sidebar.favoriteContent`, `sidebar.menuItemGone`, `sidebar.menuItemOwnAppOnly`, `home.recentApps.itemType.nav`.
