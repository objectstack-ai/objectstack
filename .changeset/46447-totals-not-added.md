---
'@objectstack/spec': minor
'@objectstack/service-analytics': minor
'@object-ui/core': minor
'@object-ui/data-objectstack': minor
'@object-ui/i18n': minor
'@object-ui/plugin-dashboard': minor
'@object-ui/plugin-report': minor
---

feat(service-analytics,ui): a total beside a quantity in different units is answered, with that quantity left empty

A report or dashboard table that shows a quantity in the unit of each record, or
an amount in the currency of each record, can now have totals. Until now the
whole query was refused with `400 INVALID_FIELD`, because that quantity cannot be
added up over units.

Each total answers the measures that can be added up. The others are `null`, and
the entry names them with the reason in a new key, `totals[].notAdded`:

```json
{ "dimensions": [], "rows": [{ "worth": 500, "pieces": null }], "notAdded": { "pieces": "unit" } }
```

The Console shows an empty cell with "Not added up: different units" or "Not
added up: different currencies". A quantity is still never added up over units,
and rows that do not show the unit are still refused.

Clause-②: yes (widening)
Metadata-protocol: none
