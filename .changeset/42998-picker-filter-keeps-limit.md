---
'@object-ui/fields': patch
---

fix(fields): a value typed in the lookup picker's filter panel narrows `lookupFilters` instead of replacing it

Clause-②: no
Metadata-protocol: none

In the lookup's table picker, a value typed in the filter panel replaced the author's limit on that column, so an amount limited to 10–20 listed the records at 50 once 50 was typed. The typed value and the limit now both apply, in the list, its search, its pages and its count; a value outside the limit finds no record. A value from `dependsOn` still replaces the limit on its column.

The panel also draws one input per column, where a from/to range drew the same input twice. For a `notIn` limit its dropdown offers the field's own options, no longer the excluded values.
