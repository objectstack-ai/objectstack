---
'@object-ui/plugin-charts': patch
---

fix(ui): a radar chart shows its category names whole on a phone

Clause-②: no
Metadata-protocol: none

On a narrow card the names at the sides of a radar chart were cut: "Urgent" read "rgent" and "Medium" read "Medi". The radar now draws smaller to make room for them, down to half its usual size. A name too long even then ends in an ellipsis, and its full text shows in the tooltip. A radar whose names already fit looks as before.
