---
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot): an answer's filter with two operators on one field reads in words

Clause-②: no
Metadata-protocol: none

In the "How this was computed" block, a filter such as `{ close_date: { $gte: "{quarter_start}", $lte: "{today}" } }` was shown as sent, as JSON. Several operators on one field now read as conditions joined by "and". `$gte` with `$lte` reads as one range ("Close Date Between {quarter_start} – Today"), or as the preset whose two bounds they are ("This quarter"), as `$between` already did. `$gte` with `$lt` reads as two conditions, because its last bound is not included. This holds for metric answers and object queries.

An `$or` with a member that holds more than one condition, such as `{ $or: [{ a: 1, b: 2 }, { c: 3 }] }`, was read as "a or b or c", which is not what it means. It is now shown as sent. An `$or` with one member reads as that member.
