---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: refuse a list view grouped by a field the engine does not group by

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #38655

<!-- adr-0087: registered publish-refuses-list-view-grouping-the-engine-does-not-group-by -->

**BREAKING** for a `grid` list view (or one with no `type`, which defaults to `grid`) whose `grouping.fields[].field` names a multi-valued, JSON-stored or `formula` field: it was accepted before and is refused now, with the fix named in the finding. The schema is unchanged and stored metadata is not rewritten or refused at boot; the refusal comes at the next publish of the view (a `view` write, or an `object` write through the object's own `listViews`), and from `os validate` / `lint` / `compile` / `build`.

- `list-view-group-field-ungroupable` (error): a grid list view's grouping level over a multi-valued field (`multiselect`, `checkboxes`, `tags`, or a `multiple` select or reference), a JSON-stored field (`json`, `address`, `composite` and the like) or a field computed on read (`formula`). A grid sends its grouping as the group header query, and the engine refuses a `groupBy` over each of these (`400 INVALID_FIELD`), so the view saved, then opened on that error and rendered no group. The verdict asks the same spec predicates the engine's two doors ask, so it refuses exactly the three storage classes the engine refuses. A dotted name is refused by the engine on another ground, which this verdict does not report (#38654). Not judged: any other list-view kind (`kanban`, `gallery`, `calendar`, `timeline`, `gantt`, `map`, `chart`, `tree`, `timesheet`), whose grouping was not measured to reach the engine, and an unknown name (`list-view-field-unknown`).

## FROM → TO

- FROM: a `grid` list view with `grouping: { fields: [{ field: 'labels' }] }` where `labels` is a `multiselect`, a JSON-stored or a `formula` field — saved, then the grid opened on `400 INVALID_FIELD`.
- TO: group by a stored single-valued field (`grouping: { fields: [{ field: 'status' }] }`, a single-valued `select`, a boolean, a single-valued lookup, or a text, number or date field), or drop the grouping and show the field as a grid column (`columns: [..., 'labels']`).

`@objectstack/lint` exports the rule id constant `LIST_VIEW_GROUP_FIELD_UNGROUPABLE`, so `os explain list-view-group-field-ungroupable` carries an entry. `@objectstack/spec` adds only the upgrade-guide entry `publish-refuses-list-view-grouping-the-engine-does-not-group-by`.
