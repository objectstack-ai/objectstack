---
'@object-ui/app-shell': patch
---

fix(app-shell): an object, app, page, dashboard, report, dataset or action renamed on an app installed as an editable copy shows its new name

Clause-②: no
Metadata-protocol: none

An app installed as an editable copy (`installMode: 'unmanaged'`) stores a translation of each name in every language it shipped with, and readers are served that translation. Renaming one of these items changed the item alone, so the old name stayed.

- **In the source language** a new name or description changes the item and its stored translation together.
- **In another language** App Studio shows that language's stored translation, says so above the boxes, and a new name changes that translation alone. The item keeps the name it stores, whatever else is changed in the same save.
- **The boxes open once the stored translations are read.** When they cannot be read, the page says why instead of opening names that would be saved in the wrong language.
- **A dashboard, a card or a report renamed in design mode** follows the same two rules.

An installed app that is not a copy, and an app with no stored translation, are saved as before.
