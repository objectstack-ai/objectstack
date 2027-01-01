---
'@object-ui/components': patch
---

fix(components): an action menu closes when one of its entries is chosen

Clause-②: no
Metadata-protocol: none

An action menu closes when an entry is chosen. This is the "More actions" menu of a list page, on a phone and on a desktop, and any `action:menu` or dropdown `action:group` on a page. Before, the menu stayed open behind the window the entry opened, and once that window was closed it still covered the page, which took no click until the menu was closed too. While a chosen action runs, the button that opens the menu is busy, as before, and when it ends the keyboard focus is back on that button unless the reader has moved it.
