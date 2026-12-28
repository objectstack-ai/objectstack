---
'@objectstack/spec': minor
'@objectstack/lint': patch
'@object-ui/types': patch
---

fix(ui): moving a line no longer overwrites a text or select field named `sequence` or `sort`

Clause-②: no
Metadata-protocol: semantic
Skills-docs: none — relationships.md already says a numeric field

<!-- adr-0087: registered line-position-field-is-a-number -->

The line grid writes each line's place (0, 1, 2) into the child's position field whenever a line is added, removed or moved. It picked that field by its name alone, so a text field named `sequence`, or a select named `sort`, lost what people had put in it on every line after one drag.

**BREAKING** FROM a position field picked by its name alone TO only a `number` field named `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort`. Metadata that relied on the name still parses, and what it does changes. A field of any other type with one of these names is an ordinary field:

- The grid never writes to it. It shows as a column of a derived grid and in the line's own form, where it was left out before.
- The lines are not read in its order. Without a `number` position field they come in the order they were created in.
- `os lint` no longer counts it as used by the grid because of its name alone (`deriveInlineGridSortField` answers the `number` field, or nothing).

An object that kept its line order in such a field no longer saves a dragged order. To keep it, make the field a `number`, or add one:

```ts
position: { type: 'number', label: 'Position' },
```

Where the field holds a value people type or pick, change nothing: it is kept now. Values that were already overwritten are not restored.
