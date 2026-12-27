---
'@objectstack/spec': minor
'@object-ui/layout': minor
'@object-ui/types': minor
'@object-ui/app-shell': minor
---

feat(spec,layout,app-shell): a sidebar entry opens the record its own `dataSource` names

Clause-②: yes (widening)
Metadata-protocol: added

An `object` navigation entry's `recordId` takes a new template variable, `{data}`: the value the entry's own `dataSource` selects. Use it for an entry that stands for one record whose id only the server knows, because it differs per organization.

```ts
{ id: 'nav_our_company', type: 'object', label: 'Our Company',
  objectName: 'account', recordId: '{data}',
  dataSource: { provider: 'api', read: { url: '/api/v1/data/account?is_own_company=true&top=1' }, path: 'records.0.id' } }
```

The console opens the record in place, without reloading, and marks the entry on that record's page and on no other. Until now the only way to write such an entry was a `url` entry over an endpoint that redirects to the record, which reloaded the whole console on every click and was never marked.

The entry is hidden while the read is pending, after it fails, and when the selected value is not an id. It never opens the object's list instead. Point `path` at the id itself: `{data.id}` is not a template variable. An entry that declares no `dataSource` behaves as before. In an app whose context selector has the id `data`, an entry with a `dataSource` now reads its own value, and an entry without one still reads the selector's.

`@object-ui/layout` exports `navRecordIdReadsData` and `navRecordIdFromData`, and `NavTemplateContext` takes an optional `entryData`, the function a host hands over so that `resolveHref` and `resolveActiveNavItem` can read an entry's bound value. Without it such an entry has no address: `NavigationRenderer`'s default visibility hides the entry. A host that passes its own `evaluateVisibility`, and `AppSchemaRenderer`, whose default does not look at the entry, draw it with the link `#` unless the host hides it.
