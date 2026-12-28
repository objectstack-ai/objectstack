---
'@object-ui/app-shell': patch
---

fix(ui): a list block that cannot read its list no longer shows a developer line to the person using the page

Clause-②: no
Metadata-protocol: none

When the answer behind a `row-table`, `tile-grid` or `avatar-stack` held something other than a list, or a `row-table` declaration could not be drawn, the red panel showed an English line such as `row-table: rows resolved to an object, not a list of rows.` in every console language. The person now reads the panel's title alone, in the language of the page.

The line that names the block and its key is now a `console.warn`, and the page editor and other preview surfaces still draw it under the title.
