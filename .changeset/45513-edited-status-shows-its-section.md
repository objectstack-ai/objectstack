---
"@object-ui/plugin-detail": patch
"@object-ui/app-shell": patch
---

fix(ui): a record edited in place shows the sections and fields its edited values admit

Clause-②: yes (widening)
Metadata-protocol: none

- Edit on a record page, on the full page and in the drawer, judged a field group's and a field's `visibleWhen` on the saved record. Picking the status that a section waits for left the section hidden, and Save then asked for its required fields. The rules are now judged on the values being edited, with the object's formulas computed over them, as the record form judges them: the section appears as soon as its rule is true, and goes when the value is changed back. This covers the details sections, the field tabs, the highlights strip and the `detail-view` body. A record nobody is editing reads as before.
- The save leaves out a value typed into a field that its own `visibleWhen` has hidden again, and a member of a hidden field group that changes nothing, so a required field that was never filled in and is out of sight again does not refuse the save. A stored value that the reader empties before its field is hidden is still written empty, and a required field refuses it.
- `@object-ui/plugin-detail` exports `draftToWrite` (and `DraftToWriteInput`), the part of an in-place draft a save writes, for a host that saves the draft itself.
