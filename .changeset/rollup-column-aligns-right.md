---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): a roll-up column that draws a figure aligns right, like the amounts beside it

Clause-②: no
Metadata-protocol: none

In a list and in a related list, a `summary` column (a paid total, a count of lines) was left-aligned, header and values, between right-aligned currency columns. It now aligns right when it draws a figure: always for `count`, `sum` and `avg`, and for a `min` or `max` that declares a `currencyConfig` or whose loaded rows hold numbers. A roll-up that draws a date keeps the default alignment, and a column's own `align` still wins. An `align: 'right'` written on such a column to work around this can stay or go. Nothing to migrate.
