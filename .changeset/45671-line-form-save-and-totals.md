---
'@object-ui/plugin-form': patch
'@object-ui/i18n': patch
---

fix(ui): an open line holds the save of its document, line totals count a default the person may not set, and typing in one header field no longer changes how the others are read

Clause-②: yes (widening)
Metadata-protocol: none

- **Save waits for the open line.** With values typed in a line's full form and not applied yet, the document's Save used to lose them: the form was reset to the stored line, or closed with the page. Save now writes nothing in that case, on a new and on a stored document: the line stays open as typed, and a sentence above the button says to choose Apply or Cancel there first. Opening another line and pressing Add wait for it too; both used to drop what was typed. In a tabbed form the tab that holds the line is marked. An open line nobody changed holds nothing.
- **The open form stays with its line.** When an earlier line was removed or the lines were moved, Apply wrote what was typed on another line, or on none, and Cancel of a new line could take another one out. The form now goes with its line, and closes when its line is removed.
- **Opening a line keeps the document as typed.** The first time a line's full form showed a field type the page had not loaded yet, the whole page was drawn again and what was typed in the header was gone. The line's form now waits for it alone.
- **Line totals count a computed default the person may not set.** A new line shows such a value and counts it in its amount and in the total, on screen and stored, in the record form and in `record:line_items`. It is still not sent: the server fills the field. A computed default that an amount reads and no column shows is counted too; it is sent only for a person who may set that field. A person who may not read the field sees neither it nor an amount built on it, as before.
- **One reading of the header.** After the first keystroke in the header of an Edit form with lines, a percent of 10% was read as 10 instead of 0.1, a checkbox never set as "no", and an empty date as empty text. Lines could lock or unlock because of typing in an unrelated field. The lines now read each header field as it is stored, changed only by the person's own edit of it. On a new document a field nobody filled reads as empty from the start, so a line column that is required unless the header says otherwise is marked at once.
- **Tax of a percent field.** The tax line under the totals read a tax rate stored as 0.1 as 0.1% until the first keystroke. It is 10% from the start.
