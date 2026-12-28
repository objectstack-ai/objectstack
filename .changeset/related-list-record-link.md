---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/objectql': minor
'@objectstack/metadata-core': minor
'@object-ui/types': minor
'@object-ui/react': minor
'@object-ui/components': minor
'@object-ui/plugin-grid': minor
'@object-ui/plugin-list': minor
'@object-ui/plugin-detail': minor
'@object-ui/app-shell': minor
---

feat(spec,ui): a related list can say which record its rows open (`recordLink`)

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #46362

A row of a related list opened its own record, whatever the list was for. On a purchase order that lists its bill lines, the reader wants the bill. A list may now name the lookup whose record its rows open:

```ts
relatedLists: [
  { list: 'purchase_bill_line', columns: ['purchase_bill', 'product', 'quantity'], recordLink: { recordId: 'purchase_bill' } },
]
```

- **It is one key in the four places that declare a related list:** an object's `relatedLists` entry, an object extension's `place.relatedLists` entry, the arrangement a `.custom` package holds, and the `record:related_list` page block. It holds for the list's tab and for the table a field group places.
- **On a computer** the first column and a press elsewhere on the row open that record. Where the first column shows another field, that value is the link, and resting on it names the record ("Purchase bill: PB-000012"). **On a phone** the whole card opens it, and the card is titled by it.
- **A row falls back to itself** when its lookup is empty or names a record the reader may not open. The answer comes with the rows; no read per row is added.
- **The row's ⋮ menu has Open**, the row's own record, in every such list, also for a reader who may change nothing. Edit and Delete stay the row's own.
- **`recordId` is a field of the listed object that holds one record** (`lookup`, `master_detail`, `user` or `tree`). A name that is no such field, one that is not a reference, one that holds several records and a dotted path are refused where the metadata is checked, with what to write instead. `object` is refused by name: the lookup names its object.

A list without `recordLink` is as before.

For hosts: `ObjectGrid` and `ObjectGallery` take `rowRecordLink`, and `DataTableSchema` has the runtime slot `onRowOpen`, which its zod face refuses by name.
