---
"@object-ui/components": patch
---

A value typed in a list cell that makes another field required now opens the fill-in dialog, as a picked or pasted value already did.

Clause-②: no
Metadata-protocol: none

The text, number and multi-line cell editors stage every keystroke, so the commit was compared with the value staged a moment before and read as no change: nothing was asked, and the server refused the save. A typed value is now compared with what the cell held when its editor opened. Typing back to the stored value, a commit without a change and Escape still ask nothing. When the dialog saves over an earlier edit the server had refused, the cell shows the saved value and the refused one is not sent again.
