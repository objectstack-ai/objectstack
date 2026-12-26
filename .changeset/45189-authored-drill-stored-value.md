---
"@object-ui/plugin-charts": patch
---

On a dataset chart with one grouping, an authored `drillDown.filter` compares the stored value of the clicked group, as the chart contract says.

Clause-②: no
Metadata-protocol: none

`${event.category}` gave the drawn name there, so a click on "High" asked for records whose priority is "High" where `high` is stored, and the list came back empty. It is now the stored value: an option's value, or the id of a related record. The drawn name stays `${event.categoryLabel}`. For the group without a value, the filter reads "has no value", where it compared the text "(None)".

If you wrote a filter that compares the drawn name with `${event.category}`, for example against a field that stores the name, use `${event.categoryLabel}` instead.

A date group still gives its bucket key (`2026-11`), which no date equals: leave `filter` out for it. A chart over an object is unchanged. On a chart with two groupings, a group without a value now also works under `$ne`, which lists the records that have a value; that click used to open nothing.
