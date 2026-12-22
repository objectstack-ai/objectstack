---
'@objectstack/skills': patch
---

docs(skills): the dashboard example of objectstack-ui keeps a named business number in the dataset measure

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

`rules/dashboards.md` of `objectstack-ui` taught a tile titled "Total Pipeline" that selected `total_amount` and dropped the closed stages with a `filter` on the tile. The name was only a title: an assistant asked for "total pipeline" found no measure of that name and answered with another number. The page now teaches where the rule lives:

- The sentence above the first widget example says that a named business number is a measure carrying its own rule, shows one (`open_pipeline`, the `sum` of `amount` with a measure `filter` on `stage`), says the tile binds it, and says what a widget `filter` is for: it scopes the view to a period or a user.
- The "Total Pipeline" tile selects `open_pipeline` and has no `filter`.
- The `headcount_by_dept` tile no longer excludes terminated employees with a tile `filter`; it selects the `headcount` measure as declared.
- The `done_this_week` tile selects `done_count` and no longer carries `status: 'done'` in its tile `filter`; its comment says the measure counts `status: 'done'`. The tile `filter` keeps the current user and the week.

The page's other tile filters stay: a year window, the current user's week, a rolling twelve months, one tag. The sentence this replaces said to keep `filter` on the widget when binding a dataset; a widget `filter` still reaches the query. The file measures the same token count as before.
