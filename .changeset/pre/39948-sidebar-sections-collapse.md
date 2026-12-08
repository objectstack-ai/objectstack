---
'@object-ui/app-shell': patch
'@object-ui/layout': patch
'@object-ui/i18n': patch
---

feat(console): the sidebar's Favorites and Recent collapse and remember it; the workbench's Recent lists every app's entries

Clause-②: yes
Metadata-protocol: none

Who sees it: every console member, in every app's sidebar, and on the workbench home.

- **Favorites and Recent collapse, and the choice is kept.** Each section's header is a button that opens and closes it, reachable from the keyboard and announcing whether it is open. The choice is one per person, the same in every app, and survives a reload and a switch to another app or device: it is kept with the person's other console preferences (the `ui.sidebar.sections` key), read in the same request as those, not in a new one, and written only when the person toggles a section. With no choice made, Favorites is open and Recent is closed. In the sidebar collapsed to icons both headers stay hidden, as before.
- **The workbench's Recent lists every app's entries.** A business app's Recent still lists what was opened in that app; the workbench's lists the newest five entries from every app. Each row is one compact line, the entry's icon on a tile in the colour of the app it was opened in and its name; the full name, its kind, its app and when it was opened are in the row's tooltip.
- **The workbench home drops its recent block from 768 px up**, where the sidebar lists the same entries; a phone keeps it. The block is titled 「最近使用」 / "Recent" in every language, the sidebar's own label.
- `@object-ui/layout`: `NavigationRenderer` takes an optional `favoritesCollapsed` / `onFavoritesCollapsedChange` pair; with the handler the Favorites header is a disclosure button, without it the header and section are unchanged.
- `@object-ui/i18n`: `home.recentApps.title` reads as each pack's `sidebar.recent`.
