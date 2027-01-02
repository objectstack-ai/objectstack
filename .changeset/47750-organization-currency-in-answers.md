---
'@objectstack/mcp': patch
'@objectstack/runtime': patch
'@objectstack/service-analytics': patch
---

fix(mcp): an amount names the organization's currency, or says that none is set

Clause-②: yes (widening)
Metadata-protocol: none

An assistant that asked for an amount got a number without its currency, and left the currency out or guessed one.

- `query_dataset`: `sourceLine` now writes each measure that is an amount with its currency, such as `Total Amount (EUR)`. The columns already carried the code. When the organization has set no default currency, the line says so.
- `aggregate_records`: `currencies` now also names the organization's default currency for a sum, average, minimum or maximum of an amount that has no currency of its own. It is `null` when the organization has set none. `source.line` states the same beside each measure.
- `query_records`: the answer gains `currencies`, by field name, for the amounts its records hold, and `source.line` states them.
- An amount with a fixed currency keeps its own. An amount whose records each carry a currency answers as before, as do counts, percentages and plain numbers.
- When the default currency cannot be read, the answer says nothing about it.

A client that reads `currencies` of `aggregate_records` may now meet `null` there. The REST answers and the Console do not change.
