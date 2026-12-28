---
'@object-ui/app-shell': patch
---

fix(app-shell): the command palette lists the entries of an app's areas

Clause-②: no
Metadata-protocol: none

In an app whose menu is divided into areas, the command palette (⌘K) listed none of the areas' entries and offered no "New …" row for their objects. It now lists what the sidebar offers the reader: the entries of every area they see, each under its area's name (`Finance › Invoices`), what the app keeps in `navigation` beside its areas under *Other*, and the "New …" rows and record search for all those objects. An entry or an area the sidebar hides stays out. An area's name finds its entries too.

An entry that two areas hold is listed once for each, and opens in the area its row names. A reader who sees only one area reads no area name, as in the app menu.

A report that only a hidden entry of an area names is no longer listed in the palette or in the app's report index; the index also reads the reports and the object order of the areas' entries.
