---
'@object-ui/fields': patch
---

fix(fields): in a line grid, an upload and the name of its file stay on their own line when a line above is removed

Clause-②: no
Metadata-protocol: none

A line grid drew its lines by their place. When a line was removed, moved or added above a line whose file was still uploading, the spinner stayed at the old place, on another line. When the upload ended, the file was on the right line but read "File" instead of its name. The grid now draws each line by which line it is, so what a cell shows stays with its line. The read-only table does the same.

The note under a line that says why a picked price was not copied also stays with its line when the line moves.

Pressing a line's Remove button with the keyboard still leaves the focus on the Remove button of the line now in that place. When the last line is removed, the focus goes to the line above it, or to Add when no line can be removed.
