---
'@objectstack/spec': minor
'@objectstack/lint': patch
'@objectstack/cli': patch
'@object-ui/types': patch
---

fix(ui): moving a line no longer overwrites a text or select field named `sequence` or `sort`

Clause-②: no
Metadata-protocol: semantic
Skills-docs: none — relationships.md already says a numeric field

<!-- adr-0087: registered line-position-field-is-a-number -->

The line grid writes each line's place (0, 1, 2) into the child's position field whenever a line is added, removed or moved. It picked that field by its name alone, so a text field named `sequence`, or a select named `sort`, lost what people had put in it on every line after one drag.

**BREAKING** FROM a position field picked by its name alone TO only a `number` field named `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort`. Metadata that relied on the name still parses, and what it does changes. A field of any other type with one of these names is an ordinary field:

- The grid never writes to it. In a derived grid and in the line's own form it is shown where a field of its type is; it was always left out before. A formula or a hidden field, for example, still shows in neither.
- The lines are not read in its order. Without a `number` position field they come in the order they were created in, or, where they are only read, in the sort of the child's default list view if it has one.
- `os lint` no longer counts it as used by the grid because of its name alone (`deriveInlineGridSortField` answers the `number` field, or nothing).
- `os migrate meta --from 19.0` still names the column a 19.0 grid totalled, and a derived grid never totalled a field with one of these names.

An object that kept its line order in such a field no longer saves a dragged order. To keep it, add a `number` field and copy the stored order into it as numbers, so that the lines already stored keep their order:

```ts
position: { type: 'number', label: 'Position' },
```

Changing the type of the old field in place converts no stored value, and saving the object that way answers 409 `destructive_change` until it is sent again with `force`.

Where the field holds a value people type or pick, change nothing: it is kept now. Values that were already overwritten are not restored.
