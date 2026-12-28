---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@object-ui/core': minor
'@object-ui/app-shell': minor
---

feat(spec,ui): a value of an action's result opens its record

Clause-②: yes (widening)
Metadata-protocol: added

An action's result can open the records it made. A column of a `format: 'table'` field, and a field that draws as text, take `recordLink: { object, recordId }`: the shown value becomes a link to that record, with `recordId` a dotted path read in the same row or answer.

```ts
columns: [
  { path: 'supplier', label: 'Supplier' },
  { path: 'number', label: 'Bill', recordLink: { object: 'erp_purchase_bill', recordId: 'id' } },
]
```

The record opens in the same window and the result stays at hand: the dialog shrinks to a small panel beside the record, a bar on a phone, until the user closes it. Closing it does not take them off the record: `onSuccess.navigate` is not run once a link has opened a record in this window. A dialog that also shows a value once (`secret`, `qrcode`, `code-list`) stays in front and opens the record in a new tab, and so do the links of a `preflight` panel. A row with no id, or an object the user may not open, draws plain text. A `recordLink` that cannot work is refused at parse with what to write instead, and an `object` nothing defines is reported as `object-reference-unknown`.

`@object-ui/core` exports the type `ResultDialogOutcome`, and a `ResultDialogHandler` may now answer it: `{ openedRecord: true }` tells the runner to leave out `onSuccess.navigate`. A handler that answers nothing compiles and works as before. Code that calls a handler and types its answer as `Promise<void>` now needs `Promise<void | ResultDialogOutcome>`, and a wrapper around a handler must return its answer, or `openedRecord` is lost.
