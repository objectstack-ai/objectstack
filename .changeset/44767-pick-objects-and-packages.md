---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(ui): objects and packages are picked from a list you can search, and declaring a dependency comes filled in

Clause-②: yes (widening)
Metadata-protocol: none

- **Declaring a dependency from the object picker.** The picker lists the objects outside the package under the package each belongs to, with "Declare a dependency" beside its name. It opens Edit package with that package and a range on its installed version already in a row, so Save is one click; the objects are pickable as soon as it saves. The range is a caret range (`^7.0.0` for 7.1.0). A pre-release version leaves the range empty, because the platform's own range check reads no pre-release.
- **Dependencies in Edit package.** The name box suggests the installed packages and shows the installed version under the row. A typed package id and a typed range still work. Packages read by the same names as on the Installed Apps page. A row with no version range says so and keeps Save disabled, because the install check refuses such a package.
- **"Add object" in a permission set.** On the Setup page of a permission set and on its Studio page, the list can be searched by label or API name. Setup lists the business objects before the platform's; Studio keeps its own headings.
- **Object fields of the metadata forms** (an agent's write-back object, a page's object, an action's object and the others that name an object). The same search, with the platform's objects last.

All of them work from the keyboard: open, type, arrow keys, Enter; Escape closes and the focus returns to the box.
