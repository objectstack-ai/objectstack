---
"@object-ui/core": patch
"@object-ui/plugin-form": patch
"@object-ui/plugin-detail": patch
"@object-ui/console": patch
---

Clause-②: yes (widening)

Metadata-protocol: none

Editing a record while somebody else adds, edits or removes one of its lines no longer ends in the "Save conflict" dialog. Saving a line works the parent's roll-up summary totals out again, which moves the parent's version, so the edit was refused although nobody had changed the record. The edit forms, the record page's inline edit, the form page and a save with lines now save on the new version when only totals, and the calculated fields and home amounts that follow them, have moved. A change of any other field still opens the dialog.

Limit: a change of a field the person saving may not read is not seen, because neither copy of the record carries it. Editing a cell in a list still asks, as before.

`@object-ui/core` exports two functions for this: `versionPastMovedTotals`, which reads a refused save and answers the version to send it on again, or `undefined`; and `writePastMovedTotals`, which runs one guarded write that way.
