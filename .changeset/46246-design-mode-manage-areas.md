---
'@objectstack/spec': minor
'@objectstack/lint': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the design mode adds, renames, sorts and deletes an app's areas

Clause-②: yes (widening)
Metadata-protocol: semantic

An app's areas could be changed only in its source or in App Studio's form. An administrator now changes them where they are listed, in the design mode's app menu.

- **Add area** is the last tile. It asks for a name and an icon.
- A tile is dragged to another place, by mouse or from the keyboard, or moved by its **⋮** menu. The order is the order of the `areas` array.
- **⋮** also has **Name and icon**, and **Delete area**. An area with items asks where they go: to another area, or off the menu. What the items open is not deleted. Taking them off the menu is refused while the area holds items the administrator may not open, and the save is refused when such items, or items added meanwhile, would go with it. An empty area goes without a question.
- An app with one menu, or with one area, ends its menu with **Add area**. In an app with one menu that makes two areas: the menu there was, under the app's name and icon, and the new one. Items keep their ids, so their translations and the app's `landing` hold. The app is saved with `areas` and without `navigation`, and its groups without `renamedFrom`, which no area may hold.
- An area's name typed outside the app's source language is that language's translation. A new area's name is its stored label too.
- **An area whose `label` equals its app's own `label`** is now shown under the app's translated name, in every language that translates the app and not the area. Before, it was shown as authored there. So the area an app's one menu became reads as the app in every language. `os i18n check` counts the translation of the app's name for it, and `os i18n extract` writes none over it. To name such an area differently in a language, translate `apps.<app>.navigation.<area id>.label` in it. An area with another name reads as before.
- An entry only renamed in another language no longer writes the menu again when its label was not its last key.

- **Other**, the area at the end for what is in no area, mostly the entries of other packages, is listed too. Its items are shown and not changed, and nothing can be moved to it.

Everything is staged, and written by the one **Save**.

`@object-ui/i18n` gains 23 message keys under `designMode.menu`.
