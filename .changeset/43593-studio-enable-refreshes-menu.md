---
'@object-ui/app-shell': patch
---

fix(studio): disabling or enabling a package refreshes the left menu and its overview at once

Clause-②: no
Metadata-protocol: none

After you disable or enable a package from its Studio overview, the left menu's counts and types, "Open app" and the number of pending changes now follow the package's new state right away.

Before, after you enabled a package again, the menu could stay without its counts and without the advanced types the package holds, and "Open app" and the pending number could stay missing until you reloaded the page. It looked as if disabling the package had deleted its content. Nothing was ever lost. No metadata changed. Nothing to migrate.
