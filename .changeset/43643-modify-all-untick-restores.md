---
'@object-ui/app-shell': patch
---

fix(console): unticking Modify All on a permission set in Setup takes back what the tick turned on

Clause-②: no
Metadata-protocol: none

In Setup's permission set editor, ticking Modify All on an object also turns on View All, Read and Delete. Unticking it before saving now returns the row to what it was, record depth included, and the page shows no unsaved change. The same holds when View All or Delete is the box that turns Modify All off. A box that was on before the tick, or that the administrator ticks in between, stays on.

Before, View All and Delete stayed on after the untick, so correcting a slip and then saving granted more than the set had. A Modify All that was already saved behaves as before: unticking it changes that box alone. No metadata changed. Nothing to migrate.
