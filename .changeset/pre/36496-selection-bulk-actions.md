---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/platform-objects': patch
'@object-ui/types': minor
'@object-ui/plugin-grid': minor
'@object-ui/plugin-list': minor
'@object-ui/plugin-view': patch
'@object-ui/plugin-detail': patch
'@object-ui/components': patch
'@object-ui/i18n': patch
---

feat(spec)!: actions that act on many records are placed at `selection`; the object's `actionLayout.selection` orders the selection bar, and a list view's `bulkActions` is retired

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered view-bulk-actions-to-action-selection -->

**BREAKING** for metadata that lists bulk actions on a list view:

- **`view.list.bulkActions` / `object.listViews.*.bulkActions` is refused at parse** (and authoring it is a `tsc` error). FROM `list: { bulkActions: ['mark_done', 'recalc'] }` TO `locations: [..., 'selection']` on the actions `mark_done` and `recalc`; when the order the lists gave is not the default (by `order`, then declaration order), also `actionLayout: { selection: { pinned: [...], more: [...] } }` on the object. Fix: run `os migrate meta --from 18` to list the edits; `--write` applies the ones it can prove (strip the key, add `'selection'`, write the arm), and hands back as a TODO an object whose lists disagree on order or need an arm on an object the stack does not declare. A list that names `delete` (the grid's built-in bulk Delete) keeps its view's Delete: on a view with authored `bulkActionDefs`, which switch the built-in Delete off, the conversion adds a `{ name: 'delete', operation: 'delete' }` def.
- **Multi-select now shows the same actions on every grid view of an object**: every action placed at `selection`, in the arm's order. A view's own `bulkActionDefs` lead the bar while the object sets no `actionLayout.selection`; with the arm set only its `pinned` names are buttons, and the defs lead the bar's 「More」 (an authored def claims its name). Where the conversion writes the arm, a view's defs move from the bar's buttons to its 「More」. A view that listed none of them now draws them too. The built-in bulk Delete follows the object's delete permission, not a view's list: a grid draws it wherever the object allows a delete, on every view with no `bulkActionDefs`, and a view with authored defs draws it only through a `{ name: 'delete', operation: 'delete' }` def; `actionLayout.selection.pinned: []` moves it, and every other action, into the bar's 「More」. **This is a change** (maintainer ruling 7268555255, accept and declare): a view whose list named actions but not `delete`, with no defs, used to hide the built-in Delete and now draws it for anyone the object lets delete. Measured: `showcase_field_zoo`'s `default` and `gated_columns` views (administrators only), and in HotCRM `crm_lead` `all_leads` and `crm_contact` `all_contacts` (Sales Manager and System Administrator). `os migrate meta --from 18` names each such view in a notice.
- **`@object-ui/types` `ListViewSchema.bulkActions` is `never`**, and the `list-view` block's `bulkActions` input is removed. The `object-grid` block's own `bulkActions` / `batchActions` props are unchanged.
- **A `record:quick_actions` bar's own `location` does not take `selection`.** The bar accepts the same set as before this change (`record_page`, `record_row`, `record_related`, `record_section`, `list`); `location: 'selection'` is refused at parse with a prescription naming those single places, because the selection bar belongs to the grid. Studio's location dropdown and the published SDUI manifest offer the same set.
- **An action written on a page component does not take `selection` either.** `action:button` / `action:icon` `locations`, an `action:group` member's `locations` and the group's own `location` filter (`PageComponentActionLocationSchema`) accept every action location but `selection`, refused at parse with a prescription naming the places they take: such an action runs once, with no selection. The `action:group` registration in the SDUI manifest offers the same set.
- **`action-dispatch-contract-mismatch`** now judges an action placed at `selection` (one dispatch per selected record) against its declared `execution`; an action placed at `selection` that declares `execution: 'aggregate'` is refused, with the fix "move it from `selection` to an aggregate `bulkActionDefs` entry".

The retirement kit: the tombstone's prescription (parse and `tsc`), the protocol-19 conversion `view-bulk-actions-to-action-selection`, the `RETIRED_KEYS_BY_MAJOR` entries `ui/ListView:bulkActions` and `ui/ObjectListView:bulkActions`, and the semantic entry `view-bulk-actions-declared-on-the-action`. A stored `view` row arrives without its object's actions, so the conversion leaves it as stored and reports a TODO; sources and package artifacts that carry the actions beside the views are rewritten.
