---
'@object-ui/plugin-form': patch
---

fix(plugin-form): a master-detail New or Edit dialog is wide enough for its line-items grid

Clause-②: no
Metadata-protocol: none

A New or Edit dialog that draws a record together with its line items (a form with `subforms`, such as an invoice and its lines) took its width from the header fields alone, at most 1024px. The line-items grid keeps a minimum width per column and scrolls sideways below it, so at common desktop widths (1280 and 1440) the last columns of a typical line grid sat past the dialog's right edge; on platforms whose scrollbars are drawn only while scrolling, nothing showed that they were there. On the showcase invoice, the line Amount column read "Amou".

Where the author declared no `modalSize`, this dialog is now up to 1152px wide, still 1rem inside the window on each side. Every column of the showcase invoice's line grid now shows at 1280 and 1440. A narrower window, the phone sheet, and a grid wider still keep the grid's sideways scroll. An authored `modalSize` is drawn as written, maximize still fills the window, and a dialog without line items is unchanged.
