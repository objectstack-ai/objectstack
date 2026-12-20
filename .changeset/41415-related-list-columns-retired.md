---
'@objectstack/spec': minor
'@objectstack/lint': patch
'@objectstack/metadata-core': patch
'@objectstack/platform-objects': patch
'@objectstack/plugin-webhooks': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-grid': patch
'@object-ui/types': patch
---

feat(spec)!: a relationship field's `relatedListColumns` retires; a related list's columns are the parent's `relatedLists` entry `columns`, the placing field group's `tableColumns`, or the bringing package's `place` entry

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #41416

<!-- adr-0087: registered field-related-list-columns-to-parent, field-related-list-columns-retired -->

**BREAKING** FROM `field.relatedListColumns` on a `lookup` or `master_detail` field TO the parent's layout: the `columns` of the parent's `relatedLists` entry `{ list, columns }` (the list's tab, and the body table a field group places), the `tableColumns` of the parent's field group that places the child (a table with no tab), or, when the parent is in another package, `place: [{ list, columns }]` on the child package's `objectExtensions` entry for the parent. Which columns a child's list shows on the parent's page is the parent's layout, not the relationship's (ruling on #41407). The field names are unchanged. No switch restores the field key.

- **Refused.** `relatedListColumns` is a `retiredKey()` tombstone: authoring it fails `tsc` and the parse, with a prescription naming the three parent keys, at `os validate`, `os build` and `os lint`. It was removed in `@objectstack/spec` 19.1.0.
- **Conversion** (protocol 19, `field-related-list-columns-to-parent`; `os migrate meta --from 18` and built artifacts):
  - Columns equal to the child's `highlightFields`, led by its name field (the columns the list derives anyway), are deleted: the list draws the same columns without them.
  - Parent in the same package: the columns go on the parent's entry for the list (`list` is the child, or `<child>.<field>` when the child has several relationships to the parent). Where the parent declares no `relatedLists`, or declares `'*'`, the entries are written in front of `'*'` in the default order, with the lists around them named bare, so no tab moves. A bare entry becomes `{ list, columns }`; an entry that already has `columns` keeps them.
  - Where the parent lists other entries but no `'*'` and not this list: a table a field group of the parent places takes the columns as that group's `tableColumns` (unless it declares its own), since naming it would add a tab; a list another package brings gets an entry appended; any other list is not drawn, so its columns are deleted with a notice.
  - Parent in another package: the columns go on the child package's `objectExtensions` entry for the parent as `place: [{ list, columns }]` (created when missing; an existing placement's own `columns` stand). They apply where the parent declares `relatedLists`; where it declares none, its tab draws the child's derived columns, which the notice says.
  - Stored object rows read together convert as one batch, so a stored child row's columns land on the stored parent row by the rules above. A built artifact, or a stored row whose parent is not read beside it, deletes the key with a notice. A malformed parent `relatedLists` keeps the key in sources with a TODO.
- **Readers.** The record page no longer reads the FK key (`deriveRelatedLists`): a list's columns are its parent entry's, else derived. The lint's object-field-refs rule no longer walks the retired position; `related-list-column-unknown` keeps judging the parent entry's columns.
- **Studio.** The field form no longer offers the key (all 11 locales). The object form's `relatedLists` entries and field-group repeater carry the columns.
- **Platform objects.** `sys_team_member`'s two lookups lose their columns; `sys_team` and `sys_user` declare them on their `relatedLists` entries instead (`sys_user`'s list is written before `'*'`, so on a page that derives the user's tabs the Teams list comes first).
- **Webhooks.** `sys_webhook`'s Recent deliveries list declares its columns (event, status, response code, attempts, last update) on its `relatedLists` entry, and the delivery's `webhook_id` lookup no longer carries them. The list shows the same columns.
- **Comments and tests only.** `@object-ui/plugin-detail`, `@object-ui/plugin-grid` and `@object-ui/types` change comments. `@objectstack/metadata-core`'s FLS classification and the SQL driver's column map keep the key, because a stored body may still carry it until it is converted.

Fix: move the columns onto the parent:

```ts
// FROM — on the child object
fields: { account: { type: 'lookup', reference: 'account', relatedListColumns: ['name', 'status', 'total'] } }  // invoice
// TO — on the parent
relatedLists: [{ list: 'invoice', columns: ['name', 'status', 'total'] }, '*']                                  // account
```
