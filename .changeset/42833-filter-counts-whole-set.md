---
'@object-ui/plugin-list': minor
---

fix(plugin-list): the counts in a list's filter dropdown cover the whole filtered set, not the loaded page

Clause-②: yes (widening)
Metadata-protocol: none

With `userFilters.fields[].showCount`, each option's count was taken from the rows on screen. With 8 open and 4 shut records and a page size of 5, the dropdown said Open 3, Shut 2. It now says Open 8, Shut 4.

- **Where the number comes from.** Each counted field asks the data source for one grouped count (`queryGroupHeaders`) under the filter and search the list itself sends, leaving out the field's own choice. A field without `showCount` asks nothing. A page turn or a sort asks nothing again; a filter change, a refresh or a write to the object does.
- **When there is no count.** While the counts load, when the read is refused or fails or its answer is cut, over a data source without `queryGroupHeaders`, and on a multi-value field, the options are listed with no number. No number is ever shown for part of the set.
- **`UserFilters` used on its own.** `UserFiltersProps` gains the optional `optionCounts`: counts by field name, then by option value. `data` is now read as every row the filters choose from, before any of them applies. A host that passes one page of rows there should pass `optionCounts` instead.
