---
'@objectstack/service-analytics': patch
---

fix(service-analytics): a report or chart grouped by a currency, number or percent field answers numbers on MySQL and PostgreSQL

Clause-②: no
Metadata-protocol: none

On MySQL and PostgreSQL a dataset query grouped by a `currency`, `number` or `percent` field answered the group key as a string with 30 decimals (`"90000.000000000000000000000000000000"`), in the rows and in the drill values, and a chart printed it as its label. SQLite answered `90000`.

The native SQL path now presents a dimension over a declared numeric column as a JSON number on every database, a column of a joined object included, by the same rule it already applied to measures and the rule the engine path applies to its own group keys. `null` stays `null`. A key with more digits than a double holds answers the nearest double, as a measure does. Text, date and datetime dimensions are unchanged, and a text column keeps its text (`"007"`) even under a dimension declared `number`.

A client that parsed the string with `Number(…)` reads the same value as before.
