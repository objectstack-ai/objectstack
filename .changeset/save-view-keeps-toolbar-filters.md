---
'@object-ui/app-shell': patch
'@object-ui/plugin-list': patch
---

fix(list): a view saved from a list opens on the records that were on screen: toolbar filters, a removed grouping and a row colour are kept

Clause-②: yes (widening)
Metadata-protocol: none

A filter picked on a list's toolbar chips was named as an unsaved change, but "Save as my view" did not store it, so the saved view showed every record. The chips' values are now conditions of the saved view, shown in its Filter row, where the reader can change or remove them. The same holds for "Save to this view" and for the "In a queue" toggle. On a shared view updated in design mode the row shows them as locked conditions, as it does every condition of a shared view; a default chip on screen at that moment becomes one of them. A relative date stays relative.

Two more changes the same save lost are kept: a grouping the reader removed no longer comes back, and a row colour picked or cleared in the View settings menu is stored. And a filter condition left unsaved on a view, then gone when the view is opened again, is no longer stored by the next save.

A chip the view itself turns on is no longer named as an unsaved change. Clearing one now is, and a view saved after that does not turn it on again.

`ListView` gains one optional host property, `onToolbarFiltersChange`, which reports the conditions the toolbar's quick filters add to the view. Existing hosts need no change. Nothing to migrate.
