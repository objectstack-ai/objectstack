---
'@object-ui/fields': patch
'@object-ui/components': patch
---

fix(ui): a date param's calendar stays off the dialog's buttons, and a record header menu entry that opens a dialog closes the menu first

Clause-②: no
Metadata-protocol: none

- **Date picker in a dialog.** The calendar popover opened below the box with nothing keeping it off the dialog's footer, so on an action's date param it covered the dialog's primary button, which took a click elsewhere to reach. In a dialog (a param dialog, a sheet, a confirm) it now opens above the box; everywhere it is collision-aware, kept 8 px off the window's edges and flipped to the other side when the preferred one has no room. A day pick still closes it.
- **Record header `⋯` menu.** An entry whose run opens a dialog (a confirmation, a param dialog, a declared result dialog, or a modal launch) now closes the menu on select; kept open, the menu stayed behind the dialog. A flow entry closes the menu on select too, whether or not its run pauses at a screen: its toast still reports the outcome, and a second click cannot fire it again while the first run is in flight. Any other entry still running with no dialog keeps the menu open with its row busy until it settles, as before. The approval levers in the record header's menu follow the same rule.

Nothing an author can write changes.
