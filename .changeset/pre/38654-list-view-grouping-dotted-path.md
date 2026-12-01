---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: refuse a grid list view grouped by a dotted path

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #38655

<!-- adr-0087: registered publish-refuses-list-view-grouping-by-a-dotted-path -->

**BREAKING** for a `grid` list view (or one with no `type`, which defaults to `grid`) whose `grouping.fields[].field` is a dotted path such as `account.name`: it was accepted before and is refused now, with the fix named in the finding. The schema is unchanged and stored metadata is not rewritten or refused at boot; the refusal comes at the next publish of the view (a `view` write, or an `object` write through the object's own `listViews`), and from `os validate` / `lint` / `compile` / `build`.

- `list-view-field-dotted` (error) now also judges a grid list view's grouping level. A grid sends its grouping as the group header query, and the engine groups by the object's own fields by their bare names, 0 hops deep: it refuses a dotted name the object does not declare, whatever its head or leaf (`400 INVALID_FIELD`), so the view saved, then opened on that error and rendered no group. The verdict asks the engine's own condition, so `account.name` and `account.tags` are refused alike. A head that names no field stays `list-view-field-unknown`. Not judged: any other list-view kind (`kanban`, `gallery`, `calendar`, `timeline`, `gantt`, `map`, `chart`, `tree`, `timesheet`), where no door fails the view: a board's one grouped count read is refused and absorbed, and the board and the gallery read the name as a flat key of the row, so a dotted name there groups nothing.

## FROM → TO

- FROM: a `grid` list view with `grouping: { fields: [{ field: 'account.name' }] }` — saved, then the grid opened on `400 INVALID_FIELD`.
- TO: group by the relation itself when it is a single-valued lookup (`grouping: { fields: [{ field: 'account' }] }`, one group per related record), or store the value on the object (a field written when the source changes) and group by that field.

`os explain list-view-field-dotted` and `os explain list-view-group-field-ungroupable` carry the new position. `@objectstack/spec` adds only the upgrade-guide entry `publish-refuses-list-view-grouping-by-a-dotted-path`.
