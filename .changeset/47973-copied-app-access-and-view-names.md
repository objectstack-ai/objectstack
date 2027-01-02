---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): a permission set, position or list view renamed on an app installed as an editable copy shows its new name

Clause-②: no
Metadata-protocol: none

An app installed as an editable copy (`installMode: 'unmanaged'`) stores a translation of each name in every language it shipped with, and readers are served that translation. Renaming a permission set, a position or a list view changed the item alone, so the old name stayed.

- **A permission set or a position** shows and edits the name and description in your language. In the source language the item and its stored translation change together; in another language the translation alone. Both are saved as a draft, take effect when the app is published, and are given up with "Discard draft".
- **A list view** renamed in Manage views, View settings or App Studio follows the same rules, and takes effect at once.
- **While such a draft is pending**, another rename in that language is refused until the app is published or the draft is discarded. The refusal now comes before anything is written, so the name and its translation both stay as they were, and it says that the app's names in this language have unpublished changes, and where to publish or discard them.
- **When the stored translations cannot be read**, the page offers to try again.

An installed app that is not a copy, and an app with no stored translation, are saved as before.
