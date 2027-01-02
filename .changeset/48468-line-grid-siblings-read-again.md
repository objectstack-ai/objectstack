---
"@object-ui/plugin-form": patch
---

fix(plugin-form): after a save of one line grid, the other lists on the record page show what the save changed

Clause-②: no
Metadata-protocol: none

A hook on the lines of one `record:line_items` may create, change or delete rows of another object shown on the same record page. After Save, the other line grids and related lists kept their old rows until the page was refreshed, and an edit there ended in a save conflict or "record not found". The page now reads its lists again after such a save, as it does after an action. Lines typed and not saved in another grid stay.
