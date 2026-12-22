---
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
---

fix(ui): a grouped list sends no flat row query, and reads the comment counts once per page of groups

Clause-②: yes (widening)
Metadata-protocol: none

A list view grouped by a field asks the server for its groups and for one page of rows per open group. It sent two more kinds of request that nothing on screen needed. `ListView` first sent the flat query of the same view and mounted the grid only after that answered, then drew none of its rows. And the comment dots asked for the counts again each time one more group's rows arrived. With five groups that answer at different times, the list now sends the group query, five row pages and one comment-count read. The row pages and the group query are unchanged, and so is every request of an ungrouped list and of a board.

`ListView` now takes its empty state, its error panel and its busy marks for such a list from the grid's own answer. The toolbar's Refresh and `refreshTrigger` now ask the groups and their rows again; before, they repeated only the flat query, so a grouped list did not change. The csv / json file the list writes itself, over a data source with no `exportDownload`, reads its rows when the reader exports.

`ObjectGrid` gains the optional runtime prop `hostedFetch` for a host that leaves the fetch to the grid: a refresh signal, and a callback that tells how the load stands. `onRowGroupsChange` is now called once every open group's page has answered, instead of once per group. Nothing to migrate.
