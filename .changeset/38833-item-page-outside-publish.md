---
'@object-ui/app-shell': patch
---

fix(app-shell): a Studio item page drops its "Unpublished draft" marks when the item is published outside the tab

Clause-②: no
Metadata-protocol: none

A Studio item page under All metadata kept the header's "Unpublished draft · N pending" chip and the unpublished-changes strip, with its Discard draft and Publish buttons, after the item's draft was published from MCP, REST or another tab. Only a browser reload cleared them. The page now follows the pending-drafts check that the Changes badge already runs: on switching back to the tab, and every 30 seconds while the tab stays visible.

- With no unsaved edit, the page reads the item again: the marks go when the draft was published or discarded elsewhere, and a draft staged elsewhere shows.
- With unsaved edits, the edits stay on the page and nothing replaces them. A draft that went away takes its marks with it. A draft that appeared shows once the edits are saved or dropped.
