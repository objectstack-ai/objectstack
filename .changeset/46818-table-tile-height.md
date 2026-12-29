---
'@object-ui/plugin-dashboard': minor
---

feat(ui): a dashboard table or pivot tile keeps the height its `layout.h` names, and its rows scroll inside

Clause-②: no
Metadata-protocol: semantic

**Dashboards you already have change their look.** This covers every `table` and `pivot` widget bound to a dataset.

- **Before:** `layout.h` was a minimum. A table of 200 rows made its tile, and the page, more than 5,000 px tall, and everything below it was out of reach.
- **Now:** `layout.h` is the tile's real height. The rows scroll inside, by mouse, touch or keyboard, and the header row and the total row stay in view. A tile with no `layout` takes the height it is placed with, four rows. On a dashboard drawn without a fixed column grid, a tile with no `layout` still grows with its rows.
- **On a phone** `layout.h` is the most the tile takes, up to 70% of the screen. A short table stays short.
- **The table runs to the edges of its card.** The body padding around it is gone, so a half-width tile at 1440 px gives the table about 50 px more, and a last column that was cut off by less than that now fits.
- **On paper** every row prints. The last rows of a long table used to print underneath the next card; they no longer do.

Charts, numbers and tables that are not bound to a dataset are unchanged: for them `layout.h` is still a minimum. No key is added, removed or refused.

To show more rows at once, give the widget a larger `layout.h`: a row of the grid is 5rem (80 px), plus the dashboard's `gap`.
