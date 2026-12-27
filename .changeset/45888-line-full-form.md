---
'@object-ui/plugin-form': patch
---

fix(plugin-form): a line's full form no longer asks for the parent, and opening it no longer makes the page jump

Clause-②: no
Metadata-protocol: none

In a master-detail form, the full form of a line with no declared form fields showed the required link to the parent. On a new parent there is no record to pick, so the line could not be applied. The form now leaves that link out, and the save writes it as before.

Opening that form while one of its field widgets was still loading hid the whole form for a moment, drew its tables anew and lost the scroll place. Now only the line's own card waits, and the card scrolls into view when it opens.
