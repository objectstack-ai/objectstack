---
'@object-ui/i18n': patch
---

fix(studio): renaming an installed package's field in a translated console now shows in that language

Clause-②: no
Metadata-protocol: none

Who sees it: a workspace administrator customizing an installed package's object in Studio while the console is in a language other than the deployment's source language (for example 简体中文 on an English-authored package).

- **Before:** a new display name or option name typed for a base field was saved into the field itself, but the package's own translation for that language kept winning, so nobody reading that language saw the change.
- **Now:** the name is staged as that language's translation in the package's paired `.custom` customization package and written by the page's Save (Cancel drops it). Readers of that language see the new name after the page reloads, other languages keep their own, and reinstalling the package leaves the rename in place. The inspector says that the new name shows only in that language.
- In the deployment's source language, with no translation shown over the name, the edit is saved into the field as before. Help text and placeholder are still saved into the field (the console reads those from the served field, where the customization already wins); a field description has no translation.
- This package adds the two inspector sentences in English and Chinese.
