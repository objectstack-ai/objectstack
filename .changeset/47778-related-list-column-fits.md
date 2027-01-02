---
'@object-ui/plugin-detail': patch
---

fix(ui): a related list in the page body shows every column that fits the first time the record is opened

Clause-②: no
Metadata-protocol: none

- On a record page in a narrower window, a related list could leave out its last column though there was room for it, until the window was made wider once. The columns to draw are now decided from the widths of what the cells show, not from an estimate of the stored values (a related person's id is much longer than the name drawn for it).
- A column left out while the names of its related records were still loading is measured again when they arrive.
- A column left out while the window was narrow comes back as soon as it fits. Before, the row actions' stretched width was counted against it.
