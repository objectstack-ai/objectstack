---
'@object-ui/app-shell': patch
---

fix(studio): a Save that renames an object or a flow says the new name

Clause-②: no
Metadata-protocol: none

In Studio, after a Save that gave an object or a flow another display name, the line "Saved, live now: …" still showed the old name. It now shows the name the item has after the Save. A Save that is refused still names the item as it was.
