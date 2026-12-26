---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): the record page's in-place address editor is wide enough to read, and marks its required parts

Clause-②: no
Metadata-protocol: none

Clicking an address on a record page opened its five inputs in a layer 192px wide, where each showed about four characters. The layer is now 448px wide where there is room, and on a phone it keeps a margin from the screen's edges.

The parts a field lists in `requiredParts` are now marked in this editor, and the missing one is named under its input when the server refuses the save. Both already worked in the record form.
