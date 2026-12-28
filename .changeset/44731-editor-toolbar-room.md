---
'@object-ui/fields': patch
---

fix(ui): a Markdown or rich text field fits a phone, and the full-screen button no longer covers the Source tab

Clause-②: no
Metadata-protocol: none

- The formatting toolbar of a Markdown or rich text field wraps to a second line where its buttons do not fit. It used to stay on one line and make the whole form wider than a phone's screen. A long address wraps and a wide table scrolls inside the field, for the same reason.
- In a form that offers the full-screen editor, the button stands beside the Visual / Source switch of a Markdown field. It covered the Source tab, so a click there opened the full-screen editor. A rich text field's toolbar and its "opens as HTML" notice leave the button room too.
