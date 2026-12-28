---
'@object-ui/app-shell': patch
'@object-ui/core': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
'@object-ui/plugin-list': patch
---

feat(app-shell): switching to an app returns to the page last open in it

From 768 px up, pressing an app in the app menu or on the workbench opens the
page the person last had open there, filters included. The app menu's row says
which page that is, for example *Last at “Opportunities”*. This now holds for
every app; before, only an app with areas remembered anything, and the workbench
always opened an app at its start.

A page that has left the app's menu, or whose record, dashboard, report or page
was deleted or closed to the person since, gives way to the app's landing, with
no error page. The memory is an address kept in the browser per person and
organization. Opening the workbench itself always opens its first page. Phones
are unchanged.

The way back is quicker, too. A list returned to no longer flashes
grey rows before its own. Lists of many dates and coloured
options draw faster, because a date's formatter and a colour's palette are kept
instead of built again for every cell.

Clause-②: yes (widening) — widened face: one new key, `layout.appSwitcher.lastPage`, in `@object-ui/i18n` (its TranslationKeys and all eleven locale packs)
Metadata-protocol: none
