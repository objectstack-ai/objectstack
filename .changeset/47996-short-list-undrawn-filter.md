---
'@object-ui/plugin-list': patch
---

fix(console): a list on a page is no longer filtered by a tab or chip it does not show

Clause-②: no
Metadata-protocol: none

- A `list-view` block in a page region draws an ungrouped grid as a short table with no tabs, filter chips or toolbar. Its `userFilters` could still filter it: a tab with `isDefault`, the first tab under `showAllRecords: false`, or a field's `defaultValues`. Whether they did depended on how the page was opened, so the same page showed 10 records or 2.
- Such a list now shows every record its own `filter` allows. To show part of the records there, put the condition in the block's `filter`.
- A grouped grid, a board and any other list that draws its tabs or chips are unchanged.
