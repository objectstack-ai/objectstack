---
"@object-ui/app-shell": patch
"@object-ui/plugin-report": patch
---

fix(app-shell, plugin-report): dataset pickers put a real match before the typed text, member names follow the picked field, and a member with no label reads as its source field

Clause-②: no
Metadata-protocol: none

Who sees it: a Studio author building a dataset, a report or a dashboard card, and anyone reading a saved dataset report.

- **The searchable pickers rank a real match first.** In the dataset designer's base-object and field pickers, the dashboard card's data-source picker and every other designer combo, an option whose label or name is what you typed comes first, then one that starts with it, then one that contains it. The "Use «text»" row is now last, so pressing Enter after typing a field's label (for example 紧急) picks that field instead of storing the typed text as a field name. With no match the row is the only one, and Enter still uses the typed text.
- **A member name filled in by a field pick follows the next pick.** Picking a field for a dimension or measure whose name is empty, or still the name the previous field filled in, now names it after the newly picked field. A name you typed yourself is kept.
- **A dimension or measure with no label of its own shows its source field's label** — 紧急程度 rather than `jinji_chengdu` — in the report and dashboard-widget member pickers, as the dataset designer's Label placeholder, and as the saved report's table, matrix and chart header. A label you wrote still wins, a row `count` keeps its caption, and nothing is written into the dataset. A member reading a field through a relationship (`account.region`) keeps its name in the saved report's headers.
