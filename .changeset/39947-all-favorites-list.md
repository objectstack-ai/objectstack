---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): a 全部收藏 (All favorites) list grouped by app, the 20-favorite cap shown as n/20, and the 21st star no longer pushes a favorite out silently

Clause-②: no
Metadata-protocol: none

Who sees it: a console user who keeps more favorites than the sidebar lists, or who stars past the cap of 20.

- **An entry to every favorite.** The sidebar's Favorites section ends with an "All favorites" row (全部收藏). The workbench shows it whenever there is any favorite; a business app shows it when its eight rows hide some of the favorites it lists, or when the member holds 15 favorites or more.
- **The list.** The row opens a popover beside the sidebar on a desktop, and a sheet from the bottom on a phone. It holds every favorite (nav pins excepted), grouped by the app it belongs to in the order of the apps, then those whose app the member can no longer open, then those that belong to no app (a conversation), last. Each row shows the tile, the name over its kind and a remove control; clicking a row opens the favorite and closes the list. The header reads the count against the cap, "Favorites 12/20" (收藏 12/20).
- **The cap is unchanged, and now visible.** Starring a 21st favorite still works as before: the new star leads and the last favorite in the list leaves. A toast now names the favorite that left, "Reached the limit of 20 favorites: “X” was removed from favorites" (已达 20 个上限，「X」已移出收藏), with Undo (撤销), which un-stars the new one and puts the old one back where it was. Undo never adds a favorite twice, nor past the cap.
- New strings `sidebar.allFavorites`, `sidebar.favoritesUnowned` and `sidebar.favoriteEvicted` in every locale pack.
