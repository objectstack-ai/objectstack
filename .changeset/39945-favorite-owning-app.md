---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): a favorite belongs to the app its address names; a star in another app reads "Starred in X"

Clause-②: yes
Metadata-protocol: none

Who sees it: a console user who starred a list view or an object in one app and meets the same item in another app.

- **One favorite per item, owned by one app.** A favorite still has one id that names no app (`view:OBJECT:VIEW`, `object:NAME`, `record:OBJECT:ID`); the app it belongs to is the one its stored address names (`/apps/APP/…`), resolved the way the `/apps/:appName/*` route resolves its segment (the package id, then the name). Nothing is migrated. A conversation (`/ai…`), an address off the console, an app that no longer resolves and a nav pin belong to no app and read as starred here in every app.
- **The list-view switcher's ☆.** A view starred in another app shows its ☆ lit; the press opens a small popover, "Starred in X" (已收藏于 X), with "Open in X" (the stored address) and "Remove from favorites" (取消收藏). It never stars the view a second time and never moves the favorite.
- **The ⋯ menus' favorites entry.** `FavoriteMenuItem` takes an optional `elsewhere`; given one, the entry reads "Starred in X" with the same two choices as a submenu. `useObjectListFavorite` answers `elsewhere` for an object favorite starred in another app, and `SidebarItemMenu` takes an optional `favoriteElsewhere`.
- **One reading for every surface.** `favoriteOwner`, `favoriteStarState` and `useFavoriteElsewhere` (`layout/favoriteOwner.ts`) are the one helper the star surfaces read; `favoriteAppSegment` moved there and is still exported from `layout/listViewFavorites.ts`.
- New strings `common.starredInApp`, `common.openInApp` and `common.unstar` in every locale pack.
