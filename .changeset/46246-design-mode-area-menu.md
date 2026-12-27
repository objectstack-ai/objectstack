---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the design mode edits the menu of an app that has areas

Clause-②: yes (widening)
Metadata-protocol: none

**The design mode edited an app's menu only when the app declared no `areas`.** It now edits the menu of an app with areas too, one area at a time. An app without areas is edited as before.

- While the design mode is on, the app menu of such an app lists its areas alone, the empty ones too. Pressing one shows its menu for editing and leaves the page where it is.
- An item or a group goes to another area from **Move to area** in its **⋮** menu. Items the administrator may not open stay where they are, and go along with the group that holds them.
- The save writes `areas` and leaves a `navigation` the app also declares as it is. It is refused when somebody has split the app in areas, or put it back in one menu, since the page was loaded.
- An installed app that was customized here offers **Restore the original menu** at the end of its menu. It removes the customization of the whole app, and the menu names translated here with it.
- Removing a menu item that a `landing` entry names removes that entry as well. The server refused the save before.
- A new object or report joined the `navigation` of an app with areas, which nobody is shown. It now joins the area when there is one. With several it joins none, and a notice says so.
- A save refused once and tried again no longer removes a menu item somebody else added in between.
- A menu item stored without an `id` gets one when its name is translated. The translation was stored under an id nothing had.

When an installed app moves from one menu to `areas`, a deployment that customized its menu keeps the menu it has. **Restore the original menu** brings the areas.

`@object-ui/i18n` gains eight message keys: `designMode.menu.moveToArea`, `areasMoved`, `refusedStoredUnread`, `areaEmpty`, `areaHidden`, `restore`, and two of `engine.studio`: `data.appMenu.severalAreas`, `customize.restoreAppDetail`.
