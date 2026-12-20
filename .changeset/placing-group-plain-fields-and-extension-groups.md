---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: a placing group's entry and total columns must be plain child fields, and an object extension's placing groups are checked too

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skill or doc teaches a dotted entry or total column on a placing group; the docs already name a plain child field for `formColumns[].name` and `amountField`

<!-- adr-0087: registered placing-group-entry-and-total-columns-plain-child-field -->

**BREAKING** accept-set narrowing of `related-list-column-unknown`, in two parts.

- **Entry and total columns of an object's placing group.** A field group that places a child (its `relatedList`) and writes `formColumns[].name` or `amountField` as a dotted path (`lead_id.name`) is now refused, even where the path resolves: an entry cell writes a field of the child row itself and the total sums a field of the child row, so a dotted one gave a cell that is never saved and no total. `os validate`, `os build` and `os lint` report it as an error, and a save of the object through the metadata write door (Studio, REST, MCP) is refused `422 INVALID_METADATA` at `fieldGroups[i].formColumns[j].name` or `fieldGroups[i].amountField`. The group's `tableColumns` are read columns and keep accepting a dotted path that resolves.
- **An object extension's placing groups.** `objectExtensions[].fieldGroups[]` and each `objectExtensions[].place[].group` now have their `tableColumns`, `formColumns[].name` and `amountField` judged against the child the same way, with the extended object as the parent. `os validate`, `os build` and `os lint` report it, and a save of an `object_extension` through the metadata write door is refused `422 INVALID_METADATA` with `related-list-ref-unknown` or `related-list-column-unknown`. An artifact is read from the package bodies when `packages[]` exists, else from the top level, once per group.
- **Stored metadata:** a stored object carrying the shape still loads and registers unchanged. Its next save is refused, even for an unrelated edit, until the column names a plain child field. A value the 18-to-19 conversion moved from a field's `inlineAmountField` / `inlineColumns[].name` onto the placing group is copied verbatim, so a dotted value there is refused the same way.

| Before (refused now) | After |
|:--|:--|
| `fieldGroups: [{ key: 'lines', relatedList: 'order_line', amountField: 'product_id.price' }]` | `amountField: 'line_total'` (a number or currency field of `order_line`) |
| `formColumns: [{ name: 'product_id.name' }]` on a placing group | `formColumns: [{ name: 'product_id' }]`, with the read value in `tableColumns: ['product_id.name']` |

FROM → TO: a dotted `formColumns[].name` / `amountField` on a placing group → a plain field of the child the group places. Fix: name the child field the cell writes or the grid totals; keep a value read through a relationship in `tableColumns`.
