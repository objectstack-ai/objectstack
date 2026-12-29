---
'@object-ui/app-shell': patch
'@object-ui/layout': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
'@objectstack/platform-objects': patch
---

feat(app-shell): the workbench home's left menu lists the person's apps

Clause-②: yes (widening)
Metadata-protocol: none

From a window 1024 px wide:

- The home's left menu starts with Home, Notifications and Approvals, then the workbench's own entries, then one row per app, **All apps** and Favorites. An app with several areas has an arrow that lists them. The Apps heading folds the list and the person's choice is kept. The home page no longer draws the apps as tiles.
- Notifications shows how many are unread, Approvals how many wait for the person.
- Home, Notifications and Approvals come from the Console: an override of the workbench can no longer leave them out, reorder them or relabel them. **An environment that had hidden Approvals in its override gets the entry back**, where the approvals service runs.
- `tabPermissions: { workbench: 'hidden' }` takes the workbench's own entries (Tasks, Notes, People) out of that person's menu. The home, its three fixed entries and the apps stay.
- An administrator who may customize the workbench finds **Customize home** at the top right of the home page. It opens the home page in Studio's page editor, where each of the home's blocks now shows as a named card instead of "Unknown component type", and **Add block** offers the home's blocks the page does not have.
- The home page lists what the person opened last on the right of the activity feed, and the home's left menu no longer has a Recent section. An override of the home page that leaves out `workbench:recent` shows none. Inside an app the menu keeps its own.

At every width:

- The default home page no longer shows My tasks, the greeting no longer counts them, and the ask box no longer suggests the overdue ones. Add the block `workbench:tasks` to an override of `workbench_home` to get all three back. An existing override that names `workbench:today` loses the tasks column until it adds the block. The Tasks entry stays in the menu.
- Someone who can open no app lands on the workbench's home instead of the no-apps page. An override of the workbench with `active: false` no longer takes the home away either. **An environment that switched the workbench off so that people land on a product app** now lands whoever has no last app on the workbench: mark that app `isDefault`, or `default_on` in a permission set, to land them on it. An override with `requiredPermissions` still withholds it from whoever lacks them.
- Coming back to the home draws what it showed last at once, at the same scroll position, and refreshes behind it.

`NavigationRenderer` takes `afterEntries`: what the host draws between the menu's own entries and a Favorites section placed at the `end`. It also takes `entryTileColors`: the palette colour of an entry that opens no object, by entry id.
