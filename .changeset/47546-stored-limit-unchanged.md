---
'@object-ui/components': patch
---

fix(ui): a stored value outside a limit added later no longer stops a save of another field

Clause-②: no
Metadata-protocol: none

- On an edit form, a stored text or number that breaks its field's length or range limit no longer stops a save of other fields when nobody changed it. The save leaves it out, and the server does not check it. A changed value is checked as before, in the same words, and a required field still has to be filled.
