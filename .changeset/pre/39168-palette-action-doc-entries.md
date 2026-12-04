---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the ⌘K palette finds `doc` and `action` navigation entries

Clause-②: no
Metadata-protocol: none

The command palette now offers the two navigation entry kinds it skipped, so every entry the sidebar shows can be found from search, by its label, its machine name, its `keywords` and the groups it sits in.

- **A `doc` entry** is offered only when the sidebar would draw it (the same readability answer), and opens the same address as its sidebar row.
- **An `action` entry** runs through the sidebar's own dispatcher: the package-scoped action lookup, the confirm and parameter dialogs and the server's permission check are unchanged. Action hits are drawn in their own group, after every place the palette goes to (menu entries, reports, Studio lists and the apps to switch to), so a query that finds a place and an action puts the place first; each row carries a "Runs" marker, and the footer reads "Run". An action that declares no `confirmText` is asked before it runs from the palette, in the runner's own confirm dialog with Cancel focused; an action that declares one is asked that, unchanged. The sidebar row behaves as before.

`@objectstack/spec`: the `keywords` describe on the navigation base and its liveness row now name all eight leaf entry kinds (every kind but `group` that carries the key) as read. No accepted value changes.

`@object-ui/i18n`: four new `console.commandPalette.*` strings (the action group's title, the "Runs" marker, the palette's confirm question and the "Run" footer), in every locale pack.

No action needed for existing metadata.
