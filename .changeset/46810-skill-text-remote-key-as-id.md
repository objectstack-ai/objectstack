---
'@objectstack/skills': patch
---

The data skill's datasource rules now say how an object over a remote table
gets its record key: a record is opened, edited and linked by the field `id`,
so a table whose key has another name maps it in `external.columnMap`
(`{ order_no: 'id' }`), the object declares the field `id` and not `order_no`,
and a create sends the key as `id`, unless the database generates it. The
example of "Federated (external) objects" maps the key beside an ordinary column. Before, the skill showed a
table whose key was already named `id`, and an object written from it over any
other table listed rows that could not be opened or edited.

Clause-②: no
Metadata-protocol: none

One file costs more tokens, the datasource rules (1052 to 1096).
