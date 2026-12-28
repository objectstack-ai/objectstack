---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/metadata-core': patch
'@objectstack/platform-objects': patch
'@object-ui/fields': minor
'@object-ui/plugin-form': patch
---

feat(spec,ui): a column of the line grid can depend on the document

Clause-②: yes (widening)
Metadata-protocol: added

A column of the grid that edits a document's lines takes `visibleWhen`, a CEL predicate over the header, read as `parent`. A receipt can show the shelf column only for a warehouse that has shelves:

```ts
formColumns: [
  { name: 'item' },
  { name: 'shelf', visibleWhen: 'parent.has_shelves == true' },
],
```

The predicate is asked once for the whole grid and follows the header as it is edited. A line that holds a value keeps the column in view, and no value is cleared; a value the grid works out itself (`computed`) does not keep its column. A column that is away flags no cell as required and is not offered in the column chooser; the server still applies the child field's own rules, so give a field of a `master_detail` child that is always `required` a `requiredWhen` with the same predicate instead. It is presentation, not a permission: the API still serves the field. The column shows while the header loads and when the predicate cannot be evaluated. `defaultHidden` keeps its meaning.

`os validate`, `os build` and saving the object refuse a predicate that reads anything but the header, an unknown header field, or a field of a record the header looks up.

A served predicate of a placed grid column (`visibleWhen`, `readonlyWhen`, `requiredWhen`) that reads a field the reader may not see is left out, whichever way it is written. A predicate that uses the row without naming a field of it is left out for every reader whose schema is masked, also one to whom nothing is denied. So is one that holds a raw string with a backslash before a quote, or a carriage return alone in a comment: write such a text in another way. Where the lines are records of the same object, and for a predicate that uses the header without naming a field of it, it stays while nothing of the object is denied to the reader.

On a record page, the lines in edit state and the `record:line_items` panel now read `readonlyWhen` and `requiredWhen` of a column against the header as it is being edited, as the edit form already did. Before, the edit state read the saved header, and the panel read none. While a header change is not saved, a cell there can be locked, or marked as required, where it was not, and it can open, or lose its mark, where it was. In the panel this holds for the saved header too: a cell whose child field has a `uiReadonlyWhen` that reads the header was always locked there, and now follows the header. No save is refused that went through before.
