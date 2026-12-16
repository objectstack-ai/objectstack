---
'@object-ui/app-shell': patch
---

feat(ui): `app`, `home` and `utility` pages keep the current tab in the address as `?tab=` (ADR-0167 D4)

Clause-②: no
Metadata-protocol: none

The console's page route now reads `?tab=` into every `page:tabs` block of an `app`, `home` or `utility` page and writes the user's choice back, with the record page's semantics. The value is the tab item's `value`. Opening a page at `?tab=VALUE` opens that tab, so a reload or a shared link lands on it. A value that names no tab, or a tab the viewer cannot see, opens the first visible tab without an error. A switch replaces the history entry and keeps its state, so Back leaves the page instead of stepping through tabs. Returning to another entry of the same page with Back or Forward, or opening a `page` navigation entry with `params: { tab: 'VALUE' }` while the page is showing, opens that entry's tab.

Every strip the page reaches through `regions`, `components` and `children` is addressed, and each honours the value only when it names one of its own tabs. A strip inside another tab's content is not addressed. A page that wants an addressable strip gives its tabs explicit `value`s, unique on the page. No key and no block is added. Record, list and interface pages are unchanged.
