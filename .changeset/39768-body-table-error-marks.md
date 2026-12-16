---
'@object-ui/plugin-form': patch
'@object-ui/plugin-detail': patch
---

refactor(ui): the body-table error marks and the selector that reads them are exported, so a rename on one side fails a test

Clause-②: yes (widening)
Metadata-protocol: none

`@object-ui/plugin-form` now exports `BODY_TABLE_ROW_ERROR_ATTR` and `BODY_TABLE_ERROR_ATTR`, the two attributes `RecordBodyTableEditor` draws on the reasons a refused save lists under a body table, and draws them by those names. `@object-ui/plugin-detail` now exports `BODY_TABLE_ERROR_SELECTOR`, the selector a record page uses to find those reasons when it opens the tab that holds one. A test in `@object-ui/app-shell` pins the selector to the two names. Nothing a user sees changes; the attribute names and the selector string are unchanged. The selector is not built from the exported names; the app-shell pin is what ties the two.
