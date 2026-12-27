---
'@objectstack/spec': minor
'@object-ui/types': minor
---

feat(spec,types)!: a menu entry that reads `{data}` and forgets its `dataSource` is refused, instead of opening the whole list

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — the UI skill already gives such an entry its own `dataSource`; the refusal message names the remedy

**BREAKING** Two inputs an app or a navigation contribution could write are now refused when it is saved, validated or built.

- **`recordId: '{data}'` on an `object` navigation entry with no `dataSource`.** `{data}` is the value the entry's own `dataSource` selects. Without one, the console opened the object's whole list from an entry meant for one record, and nothing said why. The refusal is at the entry's `recordId`.

  FROM `{ type: 'object', objectName: 'account', recordId: '{data}' }`
  TO `{ type: 'object', objectName: 'account', recordId: '{data}', dataSource: { provider: 'api', read: { url: '/api/v1/data/account?is_own_company=true&top=1' }, path: 'records.0.id' } }`

  To open the list, remove `recordId`. A group's `dataSource` is not shared with its children.
- **A context selector with the id `data`.** Its value would be read as `{data}` too, so one spelling had two meanings. FROM `id: 'data'` TO another id, such as `id: 'active_data'`, and write `{active_data}` wherever a navigation entry read the selector.

An entry with a `dataSource`, a literal `recordId`, `{current_user_id}`, `{current_org_id}` and every other selector id parse as before.

`@objectstack/spec/ui` exports the entry rule as `navItemRecordIdDataNeedsDataSource(item, ctx)`, and `@object-ui/types`' `NavigationItemSchema` runs that same function, so `objectui validate` gives the same answer.

<!-- adr-0087: registered nav-item-record-id-data-needs-data-source, app-context-selector-id-data-reserved -->
