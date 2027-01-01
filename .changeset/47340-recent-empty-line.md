---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

feat(app-shell): the workbench home's Recent says what will show up in it while it is empty

Clause-②: no
Metadata-protocol: none

Before, the workbench home drew no Recent section until something was opened. On a phone and from 1024 px up it now draws the section with one line, "Records you open will show up here." Between 768 and 1023 px the sidebar holds Recent, and the home still draws none.

The line (`home.continueEmpty`) said "Items you open". It now says "Records" in all 11 languages, on this home and on `/home`.
