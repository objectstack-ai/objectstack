---
'@objectstack/spec': minor
'@object-ui/app-shell': patch
'@object-ui/plugin-form': patch
'@objectstack/lint': patch
'@objectstack/cli': patch
'@objectstack/metadata-protocol': patch
'@objectstack/metadata': patch
'@objectstack/objectql': patch
'@objectstack/platform-objects': patch
---

feat(spec)!: a relationship field's `relatedListTitle` and `inlineTitle` retire; the titles are the parent's `relatedLists` entry `label` and the placing field group's `label`

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: #42177

<!-- adr-0087: registered field-title-keys-to-parent, field-title-keys-to-parent-retired -->

**BREAKING** FROM `field.relatedListTitle` / `field.inlineTitle` on a `lookup` or `master_detail` field TO the parent's layout: the `label` of the parent's `relatedLists` entry `{ list, label }` titles the related list, and the `label` of the parent's field group that places the child (`relatedList`) heads the placed table. A child's title on the parent's page is the parent's layout, not the relationship's (ruling 7732150933 on #41407). The translation keys move with them: `objects.<child>.fields.<field>.relatedListTitle` → `objects.<parent>._relatedLists.<list>.label`, and `.inlineTitle` → `objects.<parent>._sections.<group>.label`. No switch restores the field keys.

- **Refused.** Both field keys, and both `FieldTranslationSchema` keys, are `retiredKey()` tombstones: authoring one fails `tsc` and the parse, with a prescription naming the parent key, at `os validate`, `os build` and `os lint`. They were removed in `@objectstack/spec` 19.1.0.
- **Conversion** (protocol 19, `field-title-keys-to-parent`; `os migrate meta --from 19.0`, stored rows and built artifacts):
  - `relatedListTitle` becomes the `label` of the parent's entry for the list (`list` is the child, or `<child>.<field>` when the child has several relationships to the parent). Where the parent declares no `relatedLists`, the entry is written with `'*'` after it, so every other list keeps its place. A bare entry becomes `{ list, label }`; an entry that already has a `label` keeps it. Where the parent lists other entries but no `'*'` and not this list, the list shows no tab: a source keeps the key and reports a TODO (list it or drop the title), and a built artifact or stored row deletes it with a notice. Two such lists still draw without a tab, and both lose the title, headed by the child's plural label instead: a table a field group of the parent places, and a list another package brings.
  - `inlineTitle` becomes the `label` of the field group that places the child **only when that group holds the table alone**. When the group also holds fields, its label heads those fields and the table, so it stands and the `inlineTitle` is dropped with a notice. Where no group places the child, the form never inlined it, and the key is deleted.
  - A translation string moves to the parent key, unless that key already holds a string of its own (which stands). Where `inlineTitle` replaced a group's label, the group's old string translated the old label, so the moved string replaces it. A string whose title was deleted is deleted. In sources, a parent outside the stack keeps the key and reports a TODO; a built artifact deletes it with a notice.
- **Stored rows** (`applyConversionsToStoredItems`): object rows convert as one batch, as in 19.1's grid-key move. A stored translation row now converts with the stored object rows of its `state` beside it, so its strings land on the parent's keys. The boot hydration (`@objectstack/metadata-protocol` `loadMetaFromDb`) and the metadata service's plural read (`@objectstack/metadata` `DatabaseLoader`) serve the moved strings without writing. `os migrate meta --stored --apply` re-saves the rows. A one-row read or save of a translation row still deletes the strings with a notice, so run the stored pass first.
- **Paired `.custom` arrangement** (`@objectstack/objectql` `applyCustomArrangement`, ADR-0146 D10 amended): a `.custom` `relatedLists` entry that shows a list and has no `label` of its own now keeps the `label` the replaced entry for that exact list had (the owner's, or a placement's), so a title the conversion moved onto the owner's entry still shows under the arrangement. Only `label` is carried; a hidden entry carries nothing, and a bare child name over an owner `child.field` entry carries nothing (the served list would not be the translated one), so that case still loses the title. This also keeps an owner label authored before 19.1, which a bare arrangement entry used to drop. The lint's `_relatedLists` orphan rule and `os i18n extract` fold the same way.
- **Readers.** The i18n resolver no longer overlays either field key. The record page reads a related list's title from the parent's entry (`deriveRelatedLists`), and the app shell no longer copies the FK's `inlineTitle` onto a placed table (`MetadataProvider`): the placing group's section heads it. `os i18n extract` / `os i18n check` walk neither field key, and the save door's translated-echo restore no longer treats them as field slots.
- **Studio.** The field form no longer offers the two keys (all 11 locales). The object form's `relatedLists` entries and field-group repeater carry the titles.
- **Tests and comments only.** `@object-ui/plugin-form` changes a comment. `@objectstack/cli` changes tests and the lint corpus. `@objectstack/platform-objects` drops the two form rows' translations. The FLS classification and the SQL driver's column map keep both keys, because a stored body may still carry them until it is converted.

Fix: move each title onto the parent:

```ts
// FROM — on the child objects
fields: { account: { type: 'lookup', reference: 'account', relatedListTitle: 'Open Invoices' } }       // invoice
fields: { invoice: { type: 'master_detail', reference: 'invoice', inlineTitle: 'Line Items' } }        // invoice_line
// TO — on the parents
relatedLists: [{ list: 'invoice', label: 'Open Invoices' }, '*']                                       // account
fieldGroups: [{ key: 'lines', label: 'Line Items', relatedList: 'invoice_line', inlineEdit: 'grid' }]  // invoice
```
