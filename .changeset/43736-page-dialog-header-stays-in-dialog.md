---
'@object-ui/app-shell': patch
'@object-ui/components': patch
---

fix(ui): a page opened in a dialog from a record keeps its header inside the dialog

Clause-②: no
Metadata-protocol: none

An action on a record can open a page in a dialog. When that page had a page header, the header was drawn into the record's top bar behind the dialog: two titles, two stage tags and two Edit buttons, squeezed together. After the dialog closed, the bar showed the record's name twice. The record page and the record drawer both did this.

The header is now drawn inside the dialog, and the record's bar does not change before, during or after it. The same holds for a `dialog`, `alert-dialog`, `sheet` or `drawer` component placed on the record page itself. A page that sets `recordChrome: false` on its header to avoid the fault keeps working and no longer needs it for that.
