---
'@object-ui/app-shell': patch
---

fix(studio): the API tab's example body gives a picklist-bound select a code of its list

Clause-②: no
Metadata-protocol: none

A select, radio, multiselect or checkboxes field that takes its options from a shared picklist (`picklist: NAME`) carries no options of its own in the object as authored, so the API tab's example create body showed `"string"` for it, and the copied create was refused with 400 `VALIDATION_FAILED` (the value must be one of the picklist's values). The tab now reads the picklist and shows its first option code; while the list is unread, or when it cannot be read, the body shows a placeholder naming the list instead of a value the server refuses. A field with inline options is unchanged. No metadata changed. Nothing to migrate.
