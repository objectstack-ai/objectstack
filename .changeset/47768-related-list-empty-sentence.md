---
'@object-ui/i18n': patch
'@object-ui/plugin-detail': patch
---

fix(ui): an empty related list says "No records you can see", because it cannot tell "none" from "none for you"

Clause-②: no
Metadata-protocol: none

A related list on a record page said "No related records found" both when the record has none and when it has some that the reader may not see. A person without access concluded that nothing had been entered. The list now says "No records you can see", in all eleven languages, in the same words a list page already uses. Every reader gets the same sentence, so it does not reveal that hidden records exist.

The translation key `detail.noRelatedRecords` keeps its name. An app that overrides it keeps its own text.
