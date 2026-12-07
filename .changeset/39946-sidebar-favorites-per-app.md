---
'@object-ui/app-shell': patch
'@object-ui/layout': patch
'@object-ui/i18n': patch
---

feat(app-shell): each business app's sidebar lists only its own favorites; the workbench's lists every app's, compact, after its menu

Clause-②: yes
Metadata-protocol: none

Who sees it: a console user who stars records, list views, objects, dashboards or conversations in more than one app.

- **A business app lists its own favorites.** Its sidebar's Favorites rows are the favorites whose stored address names that app (the same reading `favoriteOwner` gives every star surface), plus those whose address names no app, such as a conversation (`/ai…`). A favorite starred in another app, or in an app that no longer resolves, is not listed there. Nav pins are unchanged: they were already per app.
- **The workbench lists every app's.** Its Favorites section holds every content favorite (other apps' nav pins are not included) and sits after the workbench menu instead of above it. Business apps keep the section where it was.
- **Compact rows in the workbench.** Each row is a tile and the name, one line, truncated. The tile draws the favorite's icon in the colour of the app it belongs to, the same face the app's icon tile has (its declared `branding.primaryColor`, else its automatic colour); a favorite no app owns draws the neutral tile. The tooltip carries the full name, the kind (a record's object), the app and when it was starred. The ⋯ menu is unchanged.
- **An app the member can no longer open.** A favorite whose address names an app that is not among the apps served to the member is drawn dimmed in the workbench, opens nothing on click, and its tooltip reads "App unavailable" (应用不可用); its ⋯ menu still removes it.
- **Inert favorite rows take the mouse.** A favorite row that opens nothing (its app is unavailable, or its conversation is gone) stays `aria-disabled` for screen readers, but no longer inherits the sidebar button's `pointer-events: none`, so hovering it opens the tooltip that says why; a click or a middle click on it still opens nothing.
- Both sidebars still list at most eight favorites.
- `NavigationRenderer` (`@object-ui/layout`) takes an optional `favoritesPlacement` (`'start'`, the default, or `'end'`): where the Favorites section sits relative to the menu. A host that passes nothing draws exactly as before.
- New strings `sidebar.appUnavailable`, `sidebar.starredWhen` and `home.recentApps.itemType.conversation` in every locale pack.
