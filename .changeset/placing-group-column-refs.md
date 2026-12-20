---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: a field group that places a child now has its tableColumns, formColumns and amountField names checked against that child

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skill or doc teaches a placing group's entry or total column that names no child field; the docs already name the child field in `formColumns[].name` and the numeric child field in `amountField`

<!-- adr-0087: not-required (already-registered placing-group-entry-and-total-columns-plain-child-field) this changeset widens that entry to the unknown-name half of the same rule's refusal on the same keys, in the same diff -->

**BREAKING** accept-set narrowing of `related-list-column-unknown`.

`related-list-column-unknown` already refused a `relatedLists[].columns` name that is no field of the child. It now also judges a placing field group's (`fieldGroups[].relatedList`) `tableColumns`, each `formColumns[].name` and `amountField` the same way, with the same dotted-path resolution. The message names the parent object, the group key and the bad name, so a misspelt column no longer surfaces only as a missing column or total on the record page or form.

- **Where it is refused.** `os validate`, `os build` and `os lint` report it as an error, and a save of the object through the metadata write door (Studio, REST, MCP) is refused `422 INVALID_METADATA` at `fieldGroups[i].formColumns[j].name` or `fieldGroups[i].amountField`.
- **What 19.0.0 accepted.** On 19.0.0 these values sat on the child's relationship field as `inlineColumns[].name` and `inlineAmountField`, and nothing judged them against the child. A typed computed column naming no child field, with the total over it, parsed and validated: the form drew a live read-only column and a footer total, and the save dropped the value. The 18-to-19 conversion copies both values onto the placing group unchanged, so `os migrate meta` moves such a column into a group this rule refuses.
- **Stored metadata:** a stored object carrying the shape still loads and registers unchanged. Its next save is refused, even for an unrelated edit, until the column names a field of the child.

| Before (refused now) | After |
|:--|:--|
| `formColumns: [{ name: 'qty' }]` where the child's field is `quantity` | `formColumns: [{ name: 'quantity' }]` |
| `formColumns: [{ name: 'line_total', type: 'number', computed: true, expr: 'quantity * unit_price' }]`, `amountField: 'line_total'`, with no `line_total` field on the child | a child field `line_total: Field.number({ expression: F\`record.quantity * record.unit_price\` })`, then `formColumns: [{ name: 'line_total' }]` and `amountField: 'line_total'`; or remove the column and `amountField` |

FROM → TO: a placing group's `formColumns[].name` / `amountField` naming no field of the child → a field of the child the group places. Fix: correct a misspelt name to the child field; for a display-only computed column, declare it as a number or currency field of the child with an `expression` (the server stores it, the grid still computes it live) and name that field, or remove the column and its total. Moving it to `tableColumns` does not keep it: read columns name child fields too.
