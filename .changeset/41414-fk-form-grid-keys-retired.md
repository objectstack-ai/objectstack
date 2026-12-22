---
'@objectstack/spec': minor
'@object-ui/plugin-form': patch
'@object-ui/app-shell': patch
'@object-ui/types': patch
'@object-ui/fields': patch
'@objectstack/lint': patch
'@objectstack/platform-objects': patch
'@objectstack/metadata-core': patch
'@objectstack/metadata-protocol': patch
'@objectstack/metadata': patch
'@objectstack/cli': patch
'@objectstack/scenarios': patch
---

feat(spec)!: a relationship field's `inlineEdit`, `inlineColumns` and `inlineAmountField` retire; the parent's placing field group carries them as `inlineEdit`, `formColumns` and `amountField`

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: #42177

<!-- adr-0087: registered field-inline-grid-keys-to-placing-group, field-inline-grid-keys-to-placing-group-retired -->

**BREAKING** FROM `field.inlineEdit` / `field.inlineColumns` / `field.inlineAmountField` on a `lookup` or `master_detail` field TO `fieldGroups[].inlineEdit` / `fieldGroups[].formColumns` / `fieldGroups[].amountField` on the parent's field group that places the child (`relatedList`). How the parent's form edits a child is the parent's layout, not the relationship's (ruling 7732150933 on #41407), and since 19.0 a child reaches the parent's form only through such a group, so the three keys move there. Each value moves unchanged. No switch restores the field keys.

- **Refused.** The three field keys are `retiredKey()` tombstones: authoring one fails `tsc` and the parse, with a prescription naming the group key, at `os validate`, `os build` and `os lint`. They were removed in `@objectstack/spec` 19.1.0.
- **Conversion** (protocol 19, `field-inline-grid-keys-to-placing-group`, applied after `master-detail-amount-field-defaulted` so that entry still reads a child's `inlineAmountField`; `os migrate meta --from 19.0`, stored rows and built artifacts): on a relationship whose parent is in the stack, each value moves onto the group the served parent draws for the child (a `.custom` extension's `fieldGroups`, else the parent's own, else an extension's `place[].group`). Where that group already declares the key, the field's value is deleted and the group's stands. Where no group places the child, the form never inlined it, so the key is deleted with a notice that names the group to add. Where the parent is not in the stack, a source keeps the key and reports a TODO; a built artifact deletes it with a notice naming the group key to write. On a field that is not a relationship, the keys are deleted.
- **Stored rows** (`applyConversionsToStoredItems`, new in `@objectstack/spec`): the doors that read every stored object row together convert them as one batch, so a stored child row's values land on its stored parent row's placing group (same environment, same state, any package). The boot hydration (`@objectstack/metadata-protocol` `loadMetaFromDb`) and the metadata service's plural read (`@objectstack/metadata` `DatabaseLoader`) serve the moved values without writing; `os migrate meta --stored --apply` re-saves both rows. A one-row read (a single item's read, a Studio edit) still deletes the child's keys with a notice, so run the stored pass before editing such a child in Studio. Where the parent has no placing group, or is not a stored row, the keys are deleted with a notice. Where a bare `relatedList: '<child>'` names two relationships of the child, the first one's values move and the second one's notice names both.
- **Readers.** `attachInlineSubforms` (app shell), `deriveDetail` / `MasterDetailForm` / `RecordBodyTableEditor` (plugin-form), `defineStack`'s identity-only column check and the lint's field-consumer, option-label and form-factor rules read the placing group only. A stored field value is no longer read beside a group. `MasterDetailForm` reads the parent's field groups off the schema its header form already loads.
- **Studio.** The field form no longer offers the three keys; the object form's field-group repeater offers `formColumns`, `inlineEdit` and `amountField`, and their help no longer names a relationship-field fallback (all 11 locales).
- **Lint.** `columns` on a field names the placing group's `formColumns` in its hint. A placing group's `formColumns` and `amountField` are judged and credited against the child.
- **Tests and comments only.** `@object-ui/types` retypes the grid field's `columns` to the spec's `InlineGridColumn`; `@object-ui/fields`, `@objectstack/metadata-core` and `@objectstack/platform-objects` change comments, translations and tests; `@objectstack/cli` and `@objectstack/scenarios` change tests and the lint corpus only. The FLS classification and the SQL driver's column map keep the three keys, because a stored body may still carry them until it is converted.

Fix: move each value onto the parent's field group whose `relatedList` names the child:

```ts
// FROM — on the child object
fields: { invoice: { type: 'master_detail', reference: 'invoice', inlineEdit: 'grid', inlineColumns: [{ name: 'product' }, { name: 'quantity' }], inlineAmountField: 'amount' } }
// TO — on the parent object
fieldGroups: [{ key: 'lines', label: 'Line Items', relatedList: 'invoice_line', inlineEdit: 'grid', formColumns: [{ name: 'product' }, { name: 'quantity' }], amountField: 'amount' }]
```

`os migrate meta --from 19.0` lists the entry `field-inline-grid-keys-to-placing-group`.
