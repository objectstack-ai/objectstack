---
'@object-ui/plugin-form': patch
'@object-ui/components': patch
---

fix(ui): what is typed in a line's full form stays with its line, also among like lines and beside an edit of the same line in the grid

Clause-②: yes (widening)
Metadata-protocol: none

- **Like lines.** In a collection that numbers its lines, with two unsaved lines alike in every cell, removing or moving the line that was open in its full form left the form on the other one, and Apply wrote what was typed there. The form now goes with its own line, and closes when that line is removed.
- **A cell of the open line edited in the grid.** It used to reset the open form, so what was typed there and not applied was gone. The form now takes the new cell value and keeps what was typed; a field typed in the form keeps the typed value.
- **Tab marks.** In a tabbed form, letting go of an open line that held the save no longer clears the mark of a tab the last save was refused on.
- `@object-ui/components` exports `FormKeepsInputContext`, a host slot of the `form` renderer: with `true`, a change of the form's opening values keeps the fields the person changed. The default is `false`, as before.
