---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): the record page edits a markdown field in the form's visual / source editor

Clause-②: no
Metadata-protocol: none

A `markdown` field edited on the record page (its own tab's Edit or Add, a field row's click, the panel's Expand, the whole-record edit session and the header highlights) now opens the same editor as the record form: visual by default, with the "Visual | Source" switch, the same pre-check that opens content the visual editor cannot keep in source mode with its one-line reason, and no write when nothing was edited. The panel's old "Write | Preview" source textarea for markdown is gone. `html` and `richtext` fields keep their editors.
