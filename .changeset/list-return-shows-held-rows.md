---
'@object-ui/types': patch
'@object-ui/data-objectstack': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(ui): going back from a record to its list shows the last rows at once

Clause-②: yes (widening)
Metadata-protocol: none

Going back from a record to its list shows the last rows at once, at the same scroll position, and reads the list again behind them. Before, the list came back empty and loaded from the start.

An edit, an inline edit, a bulk edit or a delete made in the same tab is already in those rows; a write whose effect on them is not known (a server action, a related record) drops them, and the list loads as before. With no connection the last rows stay, under a line that says they could not be refreshed, with Retry. A refused read, another account, another organization and five minutes all drop them. The flat table and its phone cards are covered; grouped tables, boards, calendars and the other layouts load as before.

New public surface, all optional:

- `@object-ui/types`: `DataSource.heldListReads` (`HeldListReads`, with `HeldListAsk`, `HeldListAnswer` and `HeldListMark`). `ObjectStackAdapter` implements it, and a data source without it keeps today's behaviour.

A column figure under the rows now has its currency from the first frame.
