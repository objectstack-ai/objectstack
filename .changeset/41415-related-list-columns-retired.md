---
'@objectstack/spec': minor
'@objectstack/lint': patch
'@objectstack/metadata-core': patch
'@objectstack/metadata-protocol': patch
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
- **Conversion** (protocol 19, `field-related-list-columns-to-parent`; `os migrate meta --from 19.0` and built artifacts):
  - Columns equal to the child's `highlightFields`, led by its name field (the columns the list derives anyway), are deleted: the list draws the same columns without them.
  - Parent in the same package: the columns go on the parent's entry for the list (`list` is the child, or `<child>.<field>` when the child has several relationships to the parent). Where the parent declares no `relatedLists`, or declares `'*'`, the entries are written in front of `'*'` in the default order, with the lists around them named bare, so none of the lists the package carries moves. Other packages' tabs can still move, and the notice names how: a list placement another package writes on the parent with no anchor stands right before `'*'`, so it now comes after the lists named there; a parent that declared no `relatedLists` now declares them, so the list placements other packages write on it start to apply; and a list of another package's child that this package does not carry stays at `'*'`, after the lists named ahead of it, even where that package registers first. A bare entry becomes `{ list, columns }`; an entry that already has `columns` keeps them. A bare entry that names several lists of one child, one of which carries columns, is split into one `<child>.<field>` entry per list, in field order, at its position, so each list keeps its own columns. Where the stack's own extension of a child it defines redeclares one of its relationship fields, the extension's definition is the one served, at the place the child declares the field: its columns move, the list keeps that place among the child's lists, and the columns on the replaced definition, which never showed, are deleted with a notice.
  - Where the parent lists other entries but no `'*'` and not this list: a table a field group of the parent places takes the columns as that group's `tableColumns` (unless it declares its own), since naming it would add a tab; a list another package brings gets an entry where the record page draws it, after the named tabs and before a trailing approvals / activity-stream run, with the other such lists ahead of it named bare; any other list is not drawn, so its columns are deleted with a notice.
  - Parent in another package: the columns go on the child package's `objectExtensions` entry for the parent as `place: [{ list, columns }]` (on the extension that already places the list, else the first one, created when missing; a new placement has no anchor, so it stands at the end of the parent's named tabs, ahead of other packages' lists no entry names; an existing placement's own `columns` stand; a bare placement naming several lists of a child the package defines is split the same way; one naming another package's child, to which the package's extension adds the lookup, is refused at `defineStack` and not applied, so it is left as it is (its own `columns` too, which never apply) and the columns go on a `<child>.<field>` placement of their own, written before it). They apply where the parent declares `relatedLists` and no entry there only covers the list (an entry naming the bare child, for a `<child>.<field>` placement, keeps its own display and leaves the placement's columns unapplied); where it declares none, its tab draws the child's derived columns. The notice says both.
  - Stored object rows read together convert as one batch, so a stored child row's columns land on the stored parent row by the rules above. A built artifact, or a stored row whose parent is not read beside it, deletes the key with a notice. Until the stored pass has run, the metadata save door refuses a save of a stored child row that still carries the key (`409 RESOURCE_CONFLICT`), as it does for the other keys the pass moves off a child; only two shapes, judged from the child row alone, do not hold the save: columns equal to the derived set, and a relationship that derives no list. Every other one holds it, whether the pass then moves the columns or deletes them because of the parent (a code-defined parent, a parent `relatedLists` that does not draw the list or is not a list, a parent entry or placing group with its own columns, a draft child whose parent has only an active row). A malformed parent `relatedLists` keeps the key in sources with a TODO.
- **Readers.** The record page no longer reads the FK key (`deriveRelatedLists`): a list's columns are its parent entry's, else derived. The lint's object-field-refs rule no longer walks the retired position; `related-list-column-unknown` keeps judging the parent entry's columns.
- **Studio.** The field form no longer offers the key (all 11 locales). The object form's `relatedLists` entries and field-group repeater carry the columns.
- **Platform objects.** `sys_team_member`'s two lookups lose their columns; `sys_team` and `sys_user` declare them on their `relatedLists` entries instead. `sys_user`'s entry is written as the conversion writes it: the lists the user page draws before Teams are named ahead of it and `'*'` closes the list, so no tab of a page that derives the user's lists moves.
- **Webhooks.** `sys_webhook`'s Recent deliveries list declares its columns (event, status, response code, attempts, last update) on its `relatedLists` entry, and the delivery's `webhook_id` lookup no longer carries them. The list shows the same columns.
- **Served object schema.** A `relatedLists` entry's `columns` are read on the child object the entry names, as a placing field group's `tableColumns` are, so column names a caller can't read stay withheld, as before. Where the caller's access to the child can't be determined, the entry is served without `columns` and its tab shows the child's derived columns.
- **Comments and tests only.** `@object-ui/plugin-detail`, `@object-ui/plugin-grid` and `@object-ui/types` change comments. `@objectstack/metadata-core`'s FLS classification and the SQL driver's column map keep the key, because a stored body may still carry it until it is converted.

Fix: move the columns onto the parent:

```ts
// FROM — on the child object
fields: { account: { type: 'lookup', reference: 'account', relatedListColumns: ['name', 'status', 'total'] } }  // invoice
// TO — on the parent
relatedLists: [{ list: 'invoice', columns: ['name', 'status', 'total'] }, '*']                                  // account
```
