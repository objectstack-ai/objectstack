---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): App Studio's package overview gets Export as a button, a Publish history tab with the revert, and is where opening a package lands

Clause-②: no
Metadata-protocol: none

A package's 概览 Overview in App Studio is now the full page.

- **Export** is a button of the page header and has left the ⋯ menu. On a read-only package that has customizations (a `.custom` package paired with it), the button reads "Export customizations of NAME" (「导出 NAME 的定制」) and downloads that `.custom` package; the read-only package itself is no longer exported from this page. On any other package it reads "Export" and downloads the package, as before.
- **Publish history** is a third tab (`?tab=history`): the package's publishes, newest first, each with what it was, when, how many items and who published it, by the user's name where the user directory has one. "Revert to last publish" is on this tab with the confirmation it always had, and has left the ⋯ menu. An entry has no revert of its own here.
- On a read-only package with customizations, the history and the revert act on the `.custom` package, the same one Pending and Publish act on. The revert is greyed only where nothing can be published (a read-only package with no customizations) or nothing is pending, and it says which.
- The ⋯ menu keeps "Edit package info", "Duplicate as a new package", "Adopt loose items" and "Manage in Setup…".
- **Opening a package lands on 概览.** The address `/studio/<package>` and App Studio's return to the package last opened now open `/studio/<package>/overview`; both opened the object list before. `/studio/<package>/data` still opens the object list, and the other retired addresses keep their redirects.
- The 「全部类型」 All types page says what is switched off beside what is customized: "3 customized · 2 switched off on HotCRM" (「HotCRM 已定制 3 项 · 已停用 2 项」). With nothing switched off the line is unchanged.
- **Read-only reasons reach keyboard and screen-reader users.** The lock beside a read-only package's name in the package switcher is named by the reason, and the switcher button is described by it, in the collapsed column too. On a read-only package with nothing to publish, the Pending tab is described by the same reason and says it in words when opened.

New `studio` keys, in en and zh: `engine.studio.overview.tab.history`, `engine.studio.overview.exportCustomizations`, `engine.studio.overview.history.{note,noteCustomizations,empty,loading,loadFailed,unreachable,published,undone,items,itemsOne}` and `engine.directory.customizations.totalSwitchedOff`. Other languages fall back to en.
