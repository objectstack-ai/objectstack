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

The predicate is asked once for the whole grid and follows the header as it is edited. A line that holds a value keeps the column in view, and no value is cleared; a value the grid works out itself (`computed`) does not keep its column. A column that is away flags no cell as required and is not offered in the column chooser; the server still applies the child field's own rules, so give a field that is always `required` a `requiredWhen` with the same predicate instead. The column shows while the header loads and when the predicate cannot be evaluated. `defaultHidden` keeps its meaning.

`os validate`, `os build` and saving the object refuse a predicate that reads anything but the header, an unknown header field, or a field of a record the header looks up.

On a record page, the lines in edit state and the `record:line_items` panel now read `readonlyWhen` and `requiredWhen` of a column against the header as it is being edited, as the edit form already did. Before, the edit state read the saved header, and the panel read none. A cell there can now be locked, or marked as required, where it was not. In the panel a cell can also open: one whose child field has a `uiReadonlyWhen` that reads the header was always locked there, and now follows the header. No save is refused that went through before.
