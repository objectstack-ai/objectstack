---
'@object-ui/plugin-form': patch
'@object-ui/components': patch
---

fix(ui): what is typed in a line's full form stays with its line, also among like lines and when the line changes under it

Clause-②: yes (widening)
Metadata-protocol: none

- **Like lines.** In a collection that numbers its lines, with two unsaved lines alike in every cell, a change of the lines could leave the full form that was open on one of them on the other, and Apply wrote what was typed there. The form now goes with its own line, and closes when that line is gone.
- **A value of the open line that changes under its form.** It used to reset the form, so what was typed there and not applied was gone. The form now takes the new value and keeps what was typed; a field typed in the form keeps the typed value.
- **Tab marks.** In a tabbed form, letting go of an open line that held the save no longer clears the mark of a tab the last save was refused on.
- `@object-ui/components` exports `FormKeepsInputContext`, a host slot of the `form` renderer: with `true`, a change of the form's opening values keeps the fields the person changed. The default is `false`, as before.
