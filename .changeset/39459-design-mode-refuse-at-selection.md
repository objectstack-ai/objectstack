---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(console): design mode refuses the app menu, record tabs and another package's dashboard when they are selected, not at Save

Clause-②: no
Metadata-protocol: none

What the design mode cannot save is now said when the item is selected, with the reason, and nothing is staged for it. The save's own checks stay, for what changes in between:

- the app's menu: when the mode is entered, the menu asks where its save would write. A draft of the app pending in App Studio (in the app's own package, or in its customization package for an installed app), an unlisted package, a walled customization door or a read-only customization package draws the menu read-only with the reason in place of the keyboard hint: no 「Add menu item」, no 「⋮」, no drag. While the check reads, the menu is read-only too;
- a record page's tabs: the tab editor asks the object's one refusal (the same question header buttons and the field layout ask) and is drawn read-only with the reason when it refuses;
- a dashboard a menu entry opens from another package than the app's: its own gate is read for that package, and when it does not let the administrator in, the dashboard says so ("This dashboard cannot be saved here: its app has no package this account can customize.") instead of staying read-only with no reason. A gate still reading says nothing.

`@object-ui/i18n` adds eight keys in every language: `designMode.menu.refusedNotListed`, `refusedPendingDraft`, `refusedWalled`, `refusedNotWritable`, and `designMode.object.tabsRefusedNotListed`, `tabsRefusedPendingDraft`, `tabsRefusedWalled`, `tabsRefusedNotWritable`.
