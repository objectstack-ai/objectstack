---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): the translation editor lists and counts a package's own texts

Clause-②: no
Metadata-protocol: none

A package whose objects look up to Users showed every text of Users, Organizations and Business Units among its own, so "45 of 407 untranslated" said little about the package. The count now covers the package's own texts. The objects it refers to outside itself are folded into one group below them, which says that a translation written there applies to every app.
