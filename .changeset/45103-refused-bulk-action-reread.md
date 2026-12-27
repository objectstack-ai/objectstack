---
"@object-ui/plugin-grid": patch
---

fix(ui): after a refused bulk action the object list page shows the current values

Clause-②: no
Metadata-protocol: none

A bulk action that runs once for all ticked rows can change some of them and then be refused. Its result window says that the list shows the current values when it is closed, but on an object list page nothing was read again: the changed rows stayed in the list with their old values, and ticked. Closing the window now reads the list again, as after a success. The same holds for a run whose answer cannot be read or leaves rows unconfirmed, and for an action of the selection bar that opens no window. A row that is still in the list stays ticked; a row that left it is no longer counted in the bar.
