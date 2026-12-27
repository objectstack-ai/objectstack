---
'@object-ui/plugin-form': patch
---

A line added to a master-detail form at the very moment its object's schema arrives starts on the object's default values, as every other new line does (#46101). It stayed without them, and the document's total was saved without that line's default.

Clause-②: no
Metadata-protocol: none
