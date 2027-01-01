---
'@object-ui/app-shell': patch
---

fix(app-shell): a field, an option or a menu entry renamed on an app installed as an editable copy shows its new name

Clause-②: no
Metadata-protocol: none

An app installed as an editable copy (`installMode: 'unmanaged'`) stores the translations it shipped with, those of its source language included. A stored translation is read over the field's own label, so a rename was saved, App Studio said "Saved, live now", and the old name stayed in every language.

- **In the source language** a new name of a field, an option or a menu entry now changes the label and its stored translation together.
- **In another language** it changes that language's stored translation, as it already does for an installed app. The other languages keep their names.
- **A menu entry renamed in design mode, and a field changed from a list,** follow the same two rules, and are written to the translation item that holds the name now. They were written to a new item that the copied one covered.

An installed app that is not a copy, and an app with no stored translation, are saved as before.
