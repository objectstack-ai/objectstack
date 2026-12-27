---
'@object-ui/plugin-form': patch
'@object-ui/i18n': patch
'@object-ui/fields': patch
---

feat(ui): a line opens in a dialog over its document, and lines can be entered one after another in it

Clause-②: yes (widening)
Metadata-protocol: none

- **Open row** opens the line in a dialog over the document, in the record's create dialog and on a page alike, with all its fields in two columns where there is room. On a phone it fills the screen. It opened in a card below the table before, often past the fold.
- **Previous** and **Next** apply what was changed and open the neighbouring line. **Add another line** applies the line and opens a new one, where the grid itself offers Add; on a new line nobody touched it stays there. A line its form refuses stays open. Values go into the unsaved document and are written by its one Save, as before.
- **Cancel** drops what was typed. Esc, the X and a press beside the dialog close the line only, never the document, and ask first when something typed would be lost. A double click on what closes the line is one press: its second half does not reach the document.
- **Order.** A line added through its full form takes the place after the last one in a collection that numbers its lines, the line just applied included. It was saved with the default place, so lines entered this way could come back in another order.
- Three language-pack keys: `form.masterDetail.previousLine`, `form.masterDetail.nextLine` and `form.masterDetail.addAnotherLine`, in all eleven packs.
- Coming back to the page with Ctrl+Tab, Alt+Tab or Cmd+Tab no longer scrolls the line grid to the focused cell.
