---
'@object-ui/console': patch
---

fix(console): a record form draws a `referenceVia` pointer pair as the record it names

Clause-②: no
Metadata-protocol: none

The Console's record forms, such as a task's or a note's form, draw a pointer pair (an object-name field plus a record-id field declaring `referenceVia`) as the record it names instead of two raw text boxes, and an editor clears the pair with one control. The Console bundle keeps the new pointer-pair code in the same form chunk as the rest of the record form, so the form still loads as one piece.
