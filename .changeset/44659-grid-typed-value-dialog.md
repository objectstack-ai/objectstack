---
"@object-ui/components": patch
"@object-ui/plugin-grid": patch
---

A value typed in a list cell that makes another field required now opens the fill-in dialog, as a picked or pasted value already did.

Clause-②: no
Metadata-protocol: none

The text, number and multi-line cell editors stage every keystroke, so the commit was compared with the value staged a moment before and read as no change: nothing was asked, and the server refused the save. A typed value is now compared with what the cell held when its editor opened. Typing back to the stored value, a commit without a change and Escape still ask nothing.

While the list asks, or reads the record to know whether it must, the new value stays in its cell with the "Saving…" mark, for a typed, a picked and a pasted value alike. It is written when nothing has to be asked, and also when the reader leaves the list before the dialog could open; the server then judges it. Cancel in the dialog, or leaving the list while the dialog is open, writes nothing. After Cancel the cell shows what it held before, and a value the server had refused comes back with its error. Save in the dialog writes the new value, and an earlier refused value of that cell is not sent again.

Two changes that both ask are asked about one after the other; the first one used to be dropped. Of two values given to one cell, the last one is written, whichever is checked first.
