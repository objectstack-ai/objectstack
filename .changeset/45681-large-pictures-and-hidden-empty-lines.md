---
'@objectstack/spec': minor
'@object-ui/types': minor
'@object-ui/plugin-detail': minor
'@object-ui/plugin-form': minor
---

feat(spec,ui): a details section can draw its pictures large, and a read-only lines table can leave itself out when it has no line

Clause-②: yes (widening)
Metadata-protocol: added

Two optional keys, for the screen and for a printed page alike. A page that writes neither is drawn as before.

- **`imageSize: 'large'`** on a section of `record:details` draws every picture of its `image` and `signature` fields, whole, two beside each other over the full width of the section. Omitted or `'small'`, a field keeps its thumbnail: at most three pictures and "+N", cropped to squares. An `avatar` field is not affected.
- **`hideEmpty: true`** on `record:line_items` leaves the block out, its title included, once its lines were read and there is none. While they load, and when they could not be read, the block is drawn. It needs `readonly: true` beside it and is refused without it, because an editable table holds the Add button for the first line.

```ts
{ type: 'record:details', properties: { sections: [{ fields: ['pictures'], imageSize: 'large' }] } }
{ type: 'record:line_items', properties: { childObject: 'erp_check', relationshipField: 'inspection', columns: [{ name: 'what' }], readonly: true, hideEmpty: true } }
```
