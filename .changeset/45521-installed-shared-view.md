---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(ui): an administrator changes an installed app's shared list view for everyone, from the list

Clause-②: yes (widening)
Metadata-protocol: none

- In Design mode, a shared view that came with an installed app can be changed as any other: "Update view" or the view settings, then "Save". The change is stored in the app's customization package, everyone sees it, and the app's own package is not written. Before, such a view could only be saved as one's own.
- A change to a shared view stores the view as its author wrote it with the changed parts. An administrator who works in another language no longer replaces the view's name with the translation on screen. When the stored view cannot be read, the view is not changed and its settings say so.
- A change taken back before "Save" leaves nothing to save.
- "Restore" in Manage views now says that everything changed in the view here is removed, its columns and filter included.
